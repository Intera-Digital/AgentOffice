import assert from "node:assert/strict";
import { test } from "node:test";
import type { ConnectorEvent } from "@agent-office/connector-sdk";
import type { Runner } from "../src/github.ts";
import { ActionsMapper, type RepoJob } from "../src/mapper.ts";

/** A job on a GitHub-hosted runner: a fresh one (id 1000 + job id) for every job, as GitHub does. */
const job = (id: number, over: Partial<RepoJob> = {}): RepoJob => ({
  id, run_id: 1, name: `build ${id}`, workflow_name: "CI", head_branch: "main", status: "in_progress", conclusion: null,
  html_url: `https://github.com/acme/web/actions/runs/1/job/${id}`, runner_id: 1000 + id, runner_name: `GitHub Actions ${1000 + id}`,
  runner_group_name: "GitHub Actions", labels: ["ubuntu-latest"], repo: "acme/web",
  steps: [{ name: "Checkout", number: 1, status: "completed", conclusion: "success" }, { name: "Run tests", number: 2, status: "in_progress", conclusion: null }],
  ...over,
});
const done = (j: RepoJob, conclusion = "success", over: Partial<RepoJob> = {}): RepoJob => ({ ...j, status: "completed", conclusion, ...over });
const selfJob = (id: number, runnerId: number, name: string, over: Partial<RepoJob> = {}) =>
  job(id, { runner_id: runnerId, runner_name: name, runner_group_name: "Default", labels: ["self-hosted", "linux"], ...over });
const runner = (id: number, over: Partial<Runner> = {}): Runner => ({ id, name: `build-0${id}`, os: "Linux", status: "online", busy: false, labels: [{ name: "self-hosted" }], ...over });
const of = <T extends ConnectorEvent["type"]>(events: ConnectorEvent[], type: T) =>
  events.filter((e): e is Extract<ConnectorEvent, { type: T }> => e.type === type);

test("the runner that picks up a job is the agent, working on it, on the step it's at", () => {
  const m = new ActionsMapper();
  const events = m.update({ jobs: [job(1)], runners: [] }, 0);
  const hello = of(events, "agent.hello")[0];
  assert.equal(hello.agent, "runner-1001");
  assert.equal(hello.team, "web");
  assert.equal(hello.persona, "ops");
  assert.equal(hello.role, "GitHub-hosted runner · ubuntu-latest");
  assert.equal(hello.temporary, true, "GitHub-hosted runners are single-use");
  const status = of(events, "agent.status")[0];
  assert.equal(status.state, "working");
  assert.equal(status.task!.title, "CI · build 1");
  assert.equal(status.task!.url, "https://github.com/acme/web/actions/runs/1/job/1");
  assert.equal(status.tool, "Run tests");
  assert.equal(status.activity, "web · main");
  assert.deepEqual(m.update({ jobs: [job(1)], runners: [] }, 10), [], "only changes are sent");
});

test("every job running at once has its own runner", () => {
  const m = new ActionsMapper();
  const events = m.update({ jobs: [job(1), job(2), job(3, { repo: "acme/api" })], runners: [] }, 0);
  assert.deepEqual(of(events, "agent.status").map((s) => s.agent), ["runner-1001", "runner-1002", "runner-1003"]);
  assert.equal(of(events, "agent.hello")[2].team, "api");
});

test("how a job ends: passed is a task done, failed shows the step, cancelled goes idle", () => {
  const m = new ActionsMapper();
  m.update({ jobs: [job(1), job(2), job(3)], runners: [] }, 0);
  const steps = [{ name: "Checkout", number: 1, status: "completed", conclusion: "success" }, { name: "Run tests", number: 2, status: "completed", conclusion: "failure" }];
  const events = m.update({ jobs: [done(job(1)), done(job(2), "failure", { steps }), done(job(3), "cancelled")], runners: [] }, 5);
  assert.deepEqual(of(events, "task.done").map((e) => [e.agent, e.task.title]), [["runner-1001", "CI · build 1"]]);
  const st = Object.fromEntries(of(events, "agent.status").map((s) => [s.agent, s]));
  assert.equal(st["runner-1001"].state, "idle");
  assert.equal(st["runner-1002"].state, "failed");
  assert.equal(st["runner-1002"].error, "Failed at “Run tests”");
  assert.equal(st["runner-1003"].state, "idle");
  assert.match(st["runner-1003"].activity!, /^Cancelled/);
});

test("single-use runners leave for good once their job's done; a failed one stays a while so you see it", () => {
  const m = new ActionsMapper({ after: 20, linger: 600 });
  m.update({ jobs: [job(1), job(2)], runners: [] }, 0);
  m.update({ jobs: [done(job(1)), done(job(2), "failure")], runners: [] }, 10);
  assert.deepEqual(of(m.update({ jobs: [], runners: [] }, 25), "agent.bye"), []);
  assert.deepEqual(of(m.update({ jobs: [], runners: [] }, 31), "agent.bye"), [{ type: "agent.bye", agent: "runner-1001", gone: true }]);
  assert.deepEqual(of(m.update({ jobs: [], runners: [] }, 300), "agent.bye"), []);
  assert.deepEqual(of(m.update({ jobs: [], runners: [] }, 611), "agent.bye"), [{ type: "agent.bye", agent: "runner-1002", gone: true }]);
  assert.deepEqual(m.present(), []);
});

test("a job we lose track of ends quietly", () => {
  const m = new ActionsMapper();
  m.update({ jobs: [job(1)], runners: [] }, 0);
  assert.deepEqual(m.tracked(), [{ repo: "acme/web", id: 1 }]);
  const events = m.update({ jobs: [], runners: [] }, 5);
  assert.equal(of(events, "agent.status")[0].state, "idle");
  assert.deepEqual(m.tracked(), []);
});

test("self-hosted runners are in while online, take their own jobs, and leave when offline, keeping their desks", () => {
  const m = new ActionsMapper();
  const first = m.update({ jobs: [], runners: [runner(1)] }, 0);
  const hello = of(first, "agent.hello")[0];
  assert.equal(hello.agent, "runner-1");
  assert.equal(hello.role, "Self-hosted runner build-01 · Linux");
  assert.equal(hello.team, "Self-hosted runners");
  assert.equal(hello.temporary, undefined, "a lasting runner is written to office.yaml");
  assert.equal(of(first, "agent.status")[0].activity, "Waiting for a job");
  const working = m.update({ jobs: [selfJob(7, 1, "build-01")], runners: [runner(1, { busy: true })] }, 10);
  assert.deepEqual(of(working, "agent.hello"), [], "same runner, no new hello");
  assert.equal(of(working, "agent.status")[0].agent, "runner-1");
  m.update({ jobs: [done(selfJob(7, 1, "build-01"))], runners: [runner(1)] }, 20);
  assert.deepEqual(of(m.update({ jobs: [], runners: [runner(1)] }, 5000), "agent.bye"), [], "online runners stay, however long they wait");
  assert.deepEqual(of(m.update({ jobs: [], runners: [runner(1, { status: "offline" })] }, 5010), "agent.bye"), [{ type: "agent.bye", agent: "runner-1" }]);
});

test("self-hosted runners we can't list appear when they take a job, and go home after a while without one", () => {
  const m = new ActionsMapper({ linger: 600 });
  const events = m.update({ jobs: [selfJob(7, 42, "mac-mini", { labels: ["self-hosted", "macOS", "ARM64"] })], runners: [] }, 0);
  const hello = of(events, "agent.hello")[0];
  assert.equal(hello.agent, "runner-42");
  assert.equal(hello.role, "Self-hosted runner mac-mini · macOS");
  assert.equal(hello.temporary, undefined);
  m.update({ jobs: [done(selfJob(7, 42, "mac-mini"))], runners: [] }, 10);
  assert.deepEqual(of(m.update({ jobs: [], runners: [] }, 611), "agent.bye"), [{ type: "agent.bye", agent: "runner-42" }], "desk kept");
  assert.equal(of(m.update({ jobs: [selfJob(8, 42, "mac-mini")], runners: [] }, 700), "agent.hello")[0].agent, "runner-42", "back for the next job");
});

test("larger and autoscaled runners, made for one job, are single-use too", () => {
  const m = new ActionsMapper();
  const big = job(1, { runner_id: 1087132805, runner_name: "vscode-large-runners-ubuntu-8-core-1087132805", runner_group_name: "vscode-large-runners", labels: ["ubuntu-8-core"] });
  const hello = of(m.update({ jobs: [big], runners: [] }, 0), "agent.hello")[0];
  assert.equal(hello.agent, "runner-1087132805");
  assert.equal(hello.temporary, true);
  assert.equal(hello.team, "vscode-large-runners");
  assert.equal(hello.role, "Runner · vscode-large-runners · ubuntu-8-core");
});

test("runners get people's names, all different, and names are freed when they leave", () => {
  const m = new ActionsMapper({ after: 0 });
  const events = m.update({ jobs: Array.from({ length: 120 }, (_, i) => job(i + 1)), runners: [] }, 0);
  const names = of(events, "agent.hello").map((h) => h.name!);
  assert.equal(new Set(names).size, 120);
  assert.ok(names.every((n) => /^[A-Z][a-z]+( \d)?$/.test(n)), names.slice(0, 5).join(", "));
  m.update({ jobs: Array.from({ length: 120 }, (_, i) => done(job(i + 1))), runners: [] }, 5);
  m.update({ jobs: [], runners: [] }, 6);
  const later = of(m.update({ jobs: Array.from({ length: 96 }, (_, i) => job(500 + i)), runners: [] }, 10), "agent.hello").map((h) => h.name!);
  assert.ok(later.every((n) => !/ \d$/.test(n)), "the plain names are free again");
});
