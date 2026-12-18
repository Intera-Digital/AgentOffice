import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { ConnectorEvent } from "@agent-office/connector-sdk";
import { EVENTS, hookUrl, read, withHooks, without, write } from "../src/install.ts";
import { describe, personaFor, Sessions, toolLabel, type Hook } from "../src/sessions.ts";

const cwd = "/Users/me/code/AgentOffice";
const hook = (hook_event_name: string, extra: Partial<Hook> = {}): Hook => ({ hook_event_name, session_id: "s1", cwd, ...extra });
const of = <T extends ConnectorEvent["type"]>(events: ConnectorEvent[], type: T) =>
  events.filter((e): e is Extract<ConnectorEvent, { type: T }> => e.type === type);
const run = (s: Sessions, ...hooks: Hook[]) => hooks.flatMap((h, i) => s.handle(h, 1000 + i));

test("a session arrives as an agent named for its project folder", () => {
  const s = new Sessions({ team: "laptop" });
  const events = run(s, hook("SessionStart", { source: "startup" }));
  const hello = of(events, "agent.hello")[0];
  assert.match(hello.agent, /^agentoffice-[0-9a-f]{4}$/);
  assert.equal(hello.role, "Claude Code · AgentOffice");
  assert.equal(hello.team, "laptop");
  assert.ok(hello.name && /^[A-Z][a-z]+$/.test(hello.name));
  assert.equal(of(events, "agent.status")[0].state, "idle");
});

test("the same folder keeps its agent; concurrent sessions join as temporary helpers", () => {
  const a = new Sessions({ team: "t" });
  const first = of(run(a, hook("SessionStart")), "agent.hello")[0].agent;
  run(a, hook("SessionEnd", { reason: "prompt_input_exit" }));
  assert.equal(of(run(a, hook("SessionStart", { session_id: "s2" })), "agent.hello")[0].agent, first);
  const extra = of(run(a, hook("SessionStart", { session_id: "s3" })), "agent.hello")[0];
  assert.equal(extra.agent, `${first}~2`);
  assert.equal(extra.reportsTo, first);
  assert.equal(extra.temporary, true);
  assert.equal(extra.meetingHelper, true);
});

test("a prompt becomes a task; tools show what's happening; Stop finishes it", () => {
  const s = new Sessions({ team: "t" });
  const events = run(s,
    hook("UserPromptSubmit", { prompt: "Fix the flaky login test\nIt fails on CI", prompt_id: "p1" }),
    hook("PreToolUse", { tool_name: "Bash", tool_input: { command: "npm test", description: "Run the tests" } }),
    hook("PreToolUse", { tool_name: "Edit", tool_input: { file_path: "/x/src/login.ts" } }),
    hook("Stop"),
  );
  const st = of(events, "agent.status");
  assert.deepEqual(st[0].task, { id: "p1", title: "Fix the flaky login test" });
  assert.deepEqual([st[1].tool, st[1].activity], ["Bash", "Run the tests"]);
  assert.equal(st[2].activity, "Editing login.ts");
  assert.deepEqual(of(events, "task.done").map((e) => e.task.title), ["Fix the flaky login test"]);
  assert.equal(st.at(-1)!.state, "idle");
});

test("permission requests queue at your door until Claude carries on", () => {
  const s = new Sessions({ team: "t" });
  const events = run(s,
    hook("UserPromptSubmit", { prompt: "Deploy" }),
    hook("PreToolUse", { tool_name: "Bash", tool_input: { command: "./deploy.sh" } }),
    hook("PermissionRequest", { tool_name: "Bash", tool_input: { command: "./deploy.sh" } }),
    hook("Notification", { notification_type: "permission_prompt", message: "Claude needs your permission to use Bash" }),
    hook("PostToolUse", { tool_name: "Bash" }),
  );
  const st = of(events, "agent.status");
  const waiting = st.filter((e) => e.state === "waiting");
  assert.equal(waiting.length, 1, "the notification doesn't queue them twice");
  assert.equal(waiting[0].ask?.title, "Allow Bash?");
  assert.equal(waiting[0].ask?.detail, "./deploy.sh");
  assert.equal(st.at(-1)!.state, "working");
});

test("errors and interrupts", () => {
  const s = new Sessions({ team: "t" });
  const failed = of(run(s, hook("UserPromptSubmit", { prompt: "x" }), hook("StopFailure", { error: "rate_limit" })), "agent.status").at(-1)!;
  assert.deepEqual([failed.state, failed.error], ["failed", "Rate limited"]);
  const events = run(s, hook("UserPromptSubmit", { prompt: "y" }), hook("Interrupt", { source: "user" }));
  assert.equal(of(events, "agent.status").at(-1)!.state, "idle");
  assert.equal(of(events, "task.done").length, 0, "an interrupted prompt isn't done");
});

test("subagents are helpers who report to the main agent and leave when finished", () => {
  const s = new Sessions({ team: "t" });
  const events = run(s,
    hook("UserPromptSubmit", { prompt: "Research" }),
    hook("PreToolUse", { tool_name: "Agent", tool_input: { description: "Find the auth code", subagent_type: "Explore" } }),
    hook("SubagentStart", { agent_id: "a1", agent_type: "Explore" }),
    hook("PreToolUse", { agent_id: "a1", agent_type: "Explore", tool_name: "Grep", tool_input: { pattern: "login" } }),
    hook("SubagentStop", { agent_id: "a1", agent_type: "Explore" }),
  );
  const main = of(events, "agent.hello")[0].agent;
  const helper = of(events, "agent.hello")[1];
  assert.equal(helper.agent, `${main}/explore`);
  assert.equal(helper.reportsTo, main);
  assert.equal(helper.role, "Explore helper");
  assert.equal(of(events, "agent.status").find((e) => e.agent === helper.agent && e.tool)?.activity, "Searching for login");
  // Working, the helper says it's working with the main agent, so the office sends them to a meeting room.
  const helperWork = of(events, "agent.status").filter((e) => e.agent === helper.agent && e.state === "working");
  assert.ok(helperWork.length && helperWork.every((e) => e.with?.[0] === main));
  assert.ok(of(events, "agent.status").filter((e) => e.agent === main).every((e) => !e.with));
  assert.deepEqual(of(events, "task.done").map((e) => [e.agent, e.task.title]), [[helper.agent, "Find the auth code"]]);
  assert.deepEqual(of(events, "agent.bye").map((e) => e.agent), [helper.agent]);
  assert.deepEqual(s.present(), [main]);
  // Turned off: subagent hooks count as the main agent.
  const quiet = new Sessions({ team: "t", subagents: false });
  assert.equal(of(run(quiet, hook("SubagentStart", { agent_id: "a1", agent_type: "Explore" })), "agent.hello").length, 1);
});

test("private mode keeps prompts, commands and file names out of the office", () => {
  const s = new Sessions({ team: "t", private: true });
  const events = run(s,
    hook("UserPromptSubmit", { prompt: "Rotate the prod database password to hunter2" }),
    hook("PreToolUse", { tool_name: "Bash", tool_input: { command: "psql -c 'alter user …'" } }),
    hook("PreToolUse", { tool_name: "Read", tool_input: { file_path: "/secrets/prod.env" } }),
  );
  const text = JSON.stringify(events);
  for (const leak of ["hunter2", "psql", "prod.env"]) assert.ok(!text.includes(leak), `leaked ${leak}`);
  assert.equal(of(events, "agent.status")[0].task?.title, "Prompt 1");
});

test("idle sessions leave; nothing happens before then", () => {
  const s = new Sessions({ team: "t", idleMs: 60_000 });
  run(s, hook("SessionStart"));
  assert.deepEqual(s.sweep(30_000), []);
  assert.equal(of(s.sweep(200_000), "agent.bye").length, 1);
  assert.deepEqual(s.present(), []);
});

test("tool labels and descriptions", () => {
  assert.equal(toolLabel("mcp__github__create_issue"), "github: create_issue");
  assert.equal(describe(hook("PreToolUse", { tool_name: "WebFetch", tool_input: { url: "https://docs.example.com/a" } }), false), "Reading docs.example.com");
  assert.equal(describe(hook("PreToolUse", { tool_name: "mcp__linear__list" }), false), "Using linear: list");
});

test("install adds the hooks, keeps everything else, and uninstall takes only ours away", () => {
  const dir = mkdtempSync(join(tmpdir(), "agent-office-claude-"));
  const path = join(dir, "settings.json");
  const theirs = { model: "opus", hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "./guard.sh" }] }] } };
  writeFileSync(path, JSON.stringify(theirs));
  const backup = write(path, withHooks(read(path), 4319));
  assert.ok(backup && readFileSync(backup, "utf8") === JSON.stringify(theirs));
  const installed = read(path);
  assert.equal(installed.model, "opus");
  assert.deepEqual(Object.keys(installed.hooks!).sort(), [...new Set([...EVENTS, "PreToolUse"])].sort());
  assert.equal(installed.hooks!.PreToolUse.length, 2, "their guard stays alongside ours");
  // Installing again (or on a new port) doesn't duplicate.
  write(path, withHooks(read(path), 5000));
  assert.equal(read(path).hooks!.PreToolUse.length, 2);
  assert.ok(JSON.stringify(read(path)).includes(hookUrl(5000)) && !JSON.stringify(read(path)).includes(hookUrl(4319)));
  write(path, without(read(path)));
  assert.deepEqual(read(path), theirs);
  // Both kinds of hook are recognised as ours.
  write(path, withHooks(read(path), 4319, "http"));
  write(path, withHooks(read(path), 4319, "curl"));
  assert.equal(read(path).hooks!.PreToolUse.length, 2);
  assert.match(String(read(path).hooks!.Stop[0].hooks[0].command), /^curl .* \|\| true$/);
  write(path, without(read(path)));
  assert.deepEqual(read(path), theirs);
  // A broken file is left alone.
  writeFileSync(path, "{ not json");
  assert.throws(() => read(path), /isn't valid JSON/);
});

test("sessions are coders, and helpers get the persona that fits their job", () => {
  assert.equal(personaFor(null), "coder");
  assert.equal(personaFor("Explore"), "researcher");
  assert.equal(personaFor("Plan"), "lead");
  assert.equal(personaFor("code-reviewer"), "tester");
  assert.equal(personaFor("general-purpose"), "coder");
});
