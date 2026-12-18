/**
 * Turns successive Paperclip snapshots into Agent Office events. Pure and
 * synchronous: no I/O, so it can be tested on its own.
 *
 * How Paperclip maps onto the office:
 *
 *   Paperclip                                  Office
 *   agent running a heartbeat                  working, on its in-progress task
 *   agent with a pending approval request      waiting: queues at the door to ask you
 *   active agent with a blocked task           blocked
 *   idle agent with a blocked task             idle, with the issue linked
 *   agent paused                               paused
 *   agent in error                             failed (shows the error)
 *   agent otherwise                            idle (wanders, coffee…)
 *   agent terminated / awaiting hire           not in the office
 *   task moves to done                         task done (XP, feed)
 *   task reassigned agent → agent              hand-off
 *   reportsTo                                  reportsTo (who they go to when stuck)
 *   role                                       team (pod), e.g. engineer → Engineering
 *   monthly spend / budget                     spend / budget
 */
import type { ConnectorEvent, TaskRef } from "@agent-office/connector-sdk";
import type { Agent, Approval, Company, Issue } from "./paperclip.ts";

export interface Snapshot {
  companies: Company[];
  agents: Agent[];
  /** Issues changed since the last snapshot (or all open issues, the first time). */
  issues: Issue[];
  /** Pending approvals; replaces the previous list. */
  approvals: Approval[];
  /** Companies whose complete list of open issues is in `issues`; others' open issues not listed are dropped. */
  complete?: string[];
}

const TEAMS: Record<string, string> = {
  ceo: "Leadership", cto: "Engineering", cmo: "Marketing", cfo: "Finance",
  security: "Engineering", engineer: "Engineering", devops: "Engineering", qa: "Engineering",
  designer: "Product", pm: "Product", researcher: "Research", general: "Operations",
};
const ROLES: Record<string, string> = {
  ceo: "CEO", cto: "CTO", cmo: "CMO", cfo: "CFO", security: "Security", engineer: "Engineer",
  designer: "Designer", pm: "Product manager", qa: "QA", devops: "DevOps", researcher: "Researcher", general: "Generalist",
};
const ASKS: Record<string, string> = {
  hire_agent: "Approve a hire",
  approve_ceo_strategy: "Approve the strategy",
  budget_override_required: "Approve going over budget",
  request_board_approval: "Needs board approval",
};
const PAUSES: Record<string, string> = {
  budget: "Paused: out of budget", emergency_stop: "Emergency stop", manual: "Paused",
  system: "Paused by Paperclip", company_archived: "Company archived", import: "Paused for import", setup: "Setting up",
};

const CLOSED = new Set(["done", "cancelled"]);

export class PaperclipMapper {
  /** Paperclip UI base, for links. */
  readonly ui: string;
  /** Last hello and status sent per agent, to send only changes. */
  readonly hellos = new Map<string, string>();
  readonly statuses = new Map<string, string>();
  /** Open issues we know about, by id. */
  readonly open = new Map<string, Issue>();
  /** Last known status and assignee of every issue we've seen. */
  readonly seen = new Map<string, { status: string; assignee: string | null }>();
  primed = false;

  constructor(ui: string) {
    this.ui = ui.replace(/\/+$/, "");
  }

  /** Agent ids that should be in the office right now. */
  present(snapshot: Snapshot): string[] {
    return snapshot.agents.filter(inOffice).map((a) => a.id);
  }

  update(s: Snapshot): ConnectorEvent[] {
    const out: ConnectorEvent[] = [];
    const companies = new Map(s.companies.map((c) => [c.id, c]));
    const several = s.companies.length > 1;
    const agents = s.agents.filter(inOffice);
    const ids = new Set(agents.map((a) => a.id));

    // Issue transitions first, so a finished task is credited before the status moves on.
    for (const issue of s.issues) {
      const before = this.seen.get(issue.id);
      const task = this.task(issue, companies.get(issue.companyId));
      if (this.primed && before && !CLOSED.has(before.status) && issue.status === "done") {
        const who = issue.assigneeAgentId ?? before.assignee;
        if (who && ids.has(who)) out.push({ type: "task.done", agent: who, task });
      } else if (this.primed && before?.assignee && issue.assigneeAgentId && before.assignee !== issue.assigneeAgentId
        && ids.has(before.assignee) && ids.has(issue.assigneeAgentId) && !CLOSED.has(issue.status)) {
        out.push({ type: "task.handoff", agent: before.assignee, to: issue.assigneeAgentId, task });
      }
      this.seen.set(issue.id, { status: issue.status, assignee: issue.assigneeAgentId });
      if (CLOSED.has(issue.status)) this.open.delete(issue.id);
      else this.open.set(issue.id, issue);
    }
    const listed = new Set(s.issues.map((i) => i.id));
    for (const companyId of s.complete ?? []) {
      for (const [id, i] of this.open) if (i.companyId === companyId && !listed.has(id)) this.open.delete(id);
    }
    if (this.seen.size > 50_000) this.seen.clear(); // forget history rather than grow forever
    this.primed = true;

    for (const a of agents) {
      const company = companies.get(a.companyId);
      const group = TEAMS[a.role] ?? "Operations";
      const hello: ConnectorEvent = {
        type: "agent.hello",
        agent: a.id,
        name: a.name,
        nameLocked: !!a.name?.trim(),
        role: a.title || ROLES[a.role] || a.role,
        team: several && company ? `${company.name} ${group}` : group,
        ...(a.reportsTo && ids.has(a.reportsTo) ? { reportsTo: a.reportsTo } : {}),
        ...(company ? { url: `${this.ui}/${company.issuePrefix}/agents/${a.urlKey}` } : {}),
      };
      const hk = JSON.stringify(hello);
      if (this.hellos.get(a.id) !== hk) {
        this.hellos.set(a.id, hk);
        out.push(hello);
      }

      const status = this.status(a, s.approvals, company);
      const sk = JSON.stringify(status);
      if (this.statuses.get(a.id) !== sk) {
        this.statuses.set(a.id, sk);
        out.push(status);
      }
    }

    // Agents that left (terminated, or gone from Paperclip).
    for (const id of [...this.hellos.keys()]) {
      if (ids.has(id)) continue;
      this.hellos.delete(id);
      this.statuses.delete(id);
      out.push({ type: "agent.bye", agent: id, gone: true });
    }
    return out;
  }

  status(a: Agent, approvals: Approval[], company: Company | undefined): ConnectorEvent {
    const money = { spent: a.spentMonthlyCents, budget: a.budgetMonthlyCents || undefined };
    const mine = [...this.open.values()]
      .filter((i) => i.assigneeAgentId === a.id)
      .sort((x, y) => y.updatedAt.localeCompare(x.updatedAt));
    const pick = (st: string) => mine.find((i) => i.status === st);
    const ref = (i: Issue | undefined) => (i ? this.task(i, company) : undefined);
    const base = { type: "agent.status" as const, agent: a.id, ...money };

    if (a.status === "paused") return { ...base, state: "paused", activity: PAUSES[a.pauseReason ?? ""] ?? "Paused" };
    if (a.status === "error") return { ...base, state: "failed", error: a.errorReason || "The agent hit an error", task: ref(pick("in_progress")) };
    const ask = approvals.filter((p) => p.requestedByAgentId === a.id).sort((x, y) => x.createdAt.localeCompare(y.createdAt))[0];
    if (ask) {
      const subject = typeof ask.payload?.name === "string" ? `: ${ask.payload.name}` : "";
      return {
        ...base, state: "waiting",
        ask: { id: ask.id, title: `${ASKS[ask.type] ?? "Needs your approval"}${subject}`, ...(company ? { url: `${this.ui}/${company.issuePrefix}/approvals/${ask.id}` } : {}) },
      };
    }
    if (a.status === "running") {
      const task = ref(pick("in_progress") ?? pick("todo"));
      return { ...base, state: "working", ...(task ? { task } : { activity: "Heartbeat: checking for work" }) };
    }
    const blocked = pick("blocked");
    if (blocked && a.status === "idle") return { ...base, state: "idle", task: ref(blocked), activity: `Assigned blocked issue: ${blocked.identifier ?? blocked.title}` };
    if (blocked) return { ...base, state: "blocked", task: ref(blocked), activity: `Blocked on ${blocked.identifier ?? blocked.title}` };
    const review = pick("in_review");
    if (review) return { ...base, state: "idle", activity: `In review: ${review.title}` };
    const next = pick("in_progress") ?? pick("todo");
    return { ...base, state: "idle", ...(next ? { activity: `Next: ${next.title}` } : {}) };
  }

  task(i: Issue, company: Company | undefined): TaskRef {
    return {
      id: i.identifier ?? i.id,
      title: i.title,
      ...(company && i.identifier ? { url: `${this.ui}/${company.issuePrefix}/issues/${i.identifier}` } : {}),
    };
  }
}

/** Terminated agents have left; agents awaiting hire approval haven't arrived yet. */
const inOffice = (a: Agent) => a.status !== "terminated" && a.status !== "pending_approval";
