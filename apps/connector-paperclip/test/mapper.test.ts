import assert from "node:assert/strict";
import { test } from "node:test";
import type { ConnectorEvent } from "@agent-office/connector-sdk";
import { PaperclipMapper, type Snapshot } from "../src/mapper.ts";
import type { Agent, Approval, Company, Issue } from "../src/paperclip.ts";

const acme: Company = { id: "c1", name: "Acme", issuePrefix: "ACM", status: "active" };
const agent = (id: string, over: Partial<Agent> = {}): Agent => ({
  id, companyId: "c1", name: id.toUpperCase(), urlKey: id, role: "engineer", title: null, status: "idle",
  reportsTo: null, budgetMonthlyCents: 5000, spentMonthlyCents: 1200, pauseReason: null, ...over,
});
const issue = (id: string, over: Partial<Issue> = {}): Issue => ({
  id, companyId: "c1", identifier: `ACM-${id}`, title: `Task ${id}`, status: "todo", assigneeAgentId: "eng", updatedAt: "2026-12-17T10:00:00Z", ...over,
});
const snap = (over: Partial<Snapshot> = {}): Snapshot => ({ companies: [acme], agents: [], issues: [], approvals: [], ...over });
const of = <T extends ConnectorEvent["type"]>(events: ConnectorEvent[], type: T) =>
  events.filter((e): e is Extract<ConnectorEvent, { type: T }> => e.type === type);

test("agents arrive with team, role, manager and a link back to Paperclip", () => {
  const m = new PaperclipMapper("http://pc:3100/");
  const events = m.update(snap({ agents: [agent("ceo", { role: "ceo" }), agent("eng", { reportsTo: "ceo", title: "Backend engineer" })] }));
  const hello = of(events, "agent.hello").find((e) => e.agent === "eng")!;
  assert.equal(hello.nameLocked, true);
  assert.equal(hello.team, "Engineering");
  assert.equal(hello.role, "Backend engineer");
  assert.equal(hello.reportsTo, "ceo");
  assert.equal(hello.url, "http://pc:3100/ACM/agents/eng");
  assert.equal(of(events, "agent.hello").find((e) => e.agent === "ceo")!.team, "Leadership");
});

test("only changes are sent", () => {
  const m = new PaperclipMapper("http://pc");
  const s = snap({ agents: [agent("eng")] });
  assert.equal(m.update(s).length, 2);
  assert.deepEqual(m.update(s), []);
  const after = m.update(snap({ agents: [agent("eng", { spentMonthlyCents: 1300 })] }));
  assert.deepEqual(after.map((e) => e.type), ["agent.status"]);
});

test("a running agent works on its in-progress task", () => {
  const m = new PaperclipMapper("http://pc");
  const events = m.update(snap({ agents: [agent("eng", { status: "running" })], issues: [issue("1", { status: "in_progress" }), issue("2")] }));
  const st = of(events, "agent.status")[0];
  assert.equal(st.state, "working");
  assert.deepEqual(st.task, { id: "ACM-1", title: "Task 1", url: "http://pc/ACM/issues/ACM-1" });
  assert.equal(st.spent, 1200);
  assert.equal(st.budget, 5000);
});

test("paused, error and blocked map to their office states", () => {
  const m = new PaperclipMapper("http://pc");
  const events = m.update(snap({
    agents: [agent("p", { status: "paused", pauseReason: "budget" }), agent("e", { status: "error", errorReason: "Rate limited" }), agent("eng")],
    issues: [issue("1", { status: "blocked" })],
  }));
  const by = Object.fromEntries(of(events, "agent.status").map((e) => [e.agent, e]));
  assert.equal(by.p.state, "paused");
  assert.equal(by.p.activity, "Paused: out of budget");
  assert.equal(by.e.state, "failed");
  assert.equal(by.e.error, "Rate limited");
  assert.equal(by.eng.state, "idle");
  assert.equal(by.eng.task?.id, "ACM-1");
  const active = m.update(snap({ agents: [agent("eng", { status: "active" })], issues: [issue("1", { status: "blocked" })] }));
  assert.equal(of(active, "agent.status")[0].state, "blocked");
});

test("a pending approval puts the requester in the queue to ask you", () => {
  const m = new PaperclipMapper("http://pc");
  const approval: Approval = { id: "ap1", companyId: "c1", type: "hire_agent", requestedByAgentId: "ceo", status: "pending", payload: { name: "Marketing Analyst" }, createdAt: "2026-12-17T09:00:00Z" };
  const events = m.update(snap({ agents: [agent("ceo", { role: "ceo" }), agent("draft", { status: "pending_approval" })], approvals: [approval] }));
  const st = of(events, "agent.status").find((e) => e.agent === "ceo")!;
  assert.equal(st.state, "waiting");
  assert.equal(st.ask?.title, "Approve a hire: Marketing Analyst");
  assert.ok(!events.some((e) => e.agent === "draft"), "the hire isn't in the office until approved");
  // Approved: the queue clears.
  assert.equal(of(m.update(snap({ agents: [agent("ceo", { role: "ceo" })] })), "agent.status")[0].state, "idle");
});

test("finished and reassigned tasks become done and hand-off events, but not on the first poll", () => {
  const m = new PaperclipMapper("http://pc");
  const agents = [agent("eng"), agent("qa", { role: "qa" })];
  const first = m.update(snap({ agents, issues: [issue("1", { status: "in_progress" }), issue("2", { status: "in_progress" }), issue("9", { status: "done" })] }));
  assert.equal(of(first, "task.done").length, 0);
  const next = m.update(snap({ agents, issues: [issue("1", { status: "done" }), issue("2", { assigneeAgentId: "qa", status: "in_review" })] }));
  assert.deepEqual(of(next, "task.done").map((e) => [e.agent, e.task.id]), [["eng", "ACM-1"]]);
  assert.deepEqual(of(next, "task.handoff").map((e) => [e.agent, e.to, e.task.id]), [["eng", "qa", "ACM-2"]]);
  // Done again is not counted twice.
  assert.equal(of(m.update(snap({ agents, issues: [issue("1", { status: "done" })] })), "task.done").length, 0);
});

test("terminated agents leave", () => {
  const m = new PaperclipMapper("http://pc");
  m.update(snap({ agents: [agent("eng")] }));
  assert.deepEqual(m.update(snap({ agents: [agent("eng", { status: "terminated" })] })), [{ type: "agent.bye", agent: "eng", gone: true }], "and free their desk");
});

test("a complete issue list drops open issues that are gone", () => {
  const m = new PaperclipMapper("http://pc");
  m.update(snap({ agents: [agent("eng", { status: "running" })], issues: [issue("1", { status: "in_progress" })] }));
  const events = m.update(snap({ agents: [agent("eng", { status: "running" })], issues: [], complete: ["c1"] }));
  assert.equal(of(events, "agent.status")[0].task, undefined);
});

test("several companies get their own pods", () => {
  const m = new PaperclipMapper("http://pc");
  const beta: Company = { id: "c2", name: "Beta", issuePrefix: "BET", status: "active" };
  const events = m.update(snap({ companies: [acme, beta], agents: [agent("a"), agent("b", { companyId: "c2" })] }));
  assert.deepEqual(of(events, "agent.hello").map((e) => e.team), ["Acme Engineering", "Beta Engineering"]);
});
