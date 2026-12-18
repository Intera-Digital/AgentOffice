/**
 * Turns Claude Code hook events into Agent Office events. Pure: no I/O, so it
 * can be tested on its own. One instance per machine.
 *
 *   Claude Code                                Office
 *   session in a project folder                an agent (the same one every session there)
 *   prompt submitted                           working on a task titled from the prompt
 *   tool use                                   the tool and what it's doing
 *   permission request / needs input           waiting: queues at your door
 *   turn finished (Stop)                       task done, then idle
 *   API error (StopFailure)                    failed
 *   interrupted                                idle
 *   subagent                                   a helper who reports to the main agent
 *   session ends, or idle too long             leaves
 */
import { createHash } from "node:crypto";
import type { ConnectorEvent, TaskRef } from "@agent-office/connector-sdk";

/** The parts of a hook's stdin/POST body we read. See code.claude.com/docs/en/hooks. */
export interface Hook {
  hook_event_name: string;
  session_id: string;
  cwd?: string;
  prompt_id?: string;
  prompt?: string;
  tool_name?: string;
  tool_input?: Record<string, unknown>;
  tool_use_id?: string;
  notification_type?: string;
  message?: string;
  error?: string;
  agent_id?: string;
  agent_type?: string;
  source?: string;
  reason?: string;
}

export interface SessionOptions {
  /** Office team (pod) for this machine's agents. */
  team: string;
  /** Hide prompts, commands and file names; show only what kind of thing is happening. */
  private?: boolean;
  /** Show subagents as helpers. */
  subagents?: boolean;
  /** Sessions with no hooks for this long leave the office. */
  idleMs?: number;
}

interface Agent {
  id: string;
  /** For a helper: the session's agent, whom they work with (and meet). */
  boss?: string;
  task: TaskRef | null;
  /** Last status sent, to send only changes. */
  last: string;
  state: "idle" | "working" | "waiting" | "failed";
}

interface Session {
  main: Agent;
  project: string;
  seen: number;
  prompts: number;
  subs: Map<string, Agent>;
  /** Descriptions of Agent tool calls not yet matched to a SubagentStart. */
  delegated: string[];
}

const NAMES = [
  "Ada", "Alan", "Ari", "Bea", "Cal", "Cleo", "Dot", "Eli", "Esme", "Finn", "Gus", "Hana", "Iggy", "Ines", "Jo", "Kai",
  "Lena", "Leo", "Lou", "Mae", "Milo", "Nia", "Noor", "Oli", "Otto", "Pia", "Quin", "Remy", "Rosa", "Sami", "Suki",
  "Tam", "Theo", "Uma", "Vic", "Wren", "Yara", "Zed", "Bo", "Ivy", "Juno", "Kit", "Mika", "Nell", "Ozzy", "Pip", "Rue", "Sol",
];

const ERRORS: Record<string, string> = {
  rate_limit: "Rate limited", authentication_failed: "Not logged in", billing_error: "Billing problem",
  server_error: "API server error", max_output_tokens: "Hit the output limit", invalid_request: "Invalid request",
  model_not_found: "Model not found", account_on_hold: "Account on hold", oauth_org_not_allowed: "Organisation not allowed",
  cloud_credential_error: "Cloud credentials problem",
};

const hash = (s: string, n = 4) => createHash("sha256").update(s).digest("hex").slice(0, n);
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32) || "project";
const base = (p: unknown) => String(p ?? "").split(/[\\/]/).filter(Boolean).pop() ?? "";
const clip = (s: unknown, n: number) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n - 1).trimEnd() + "…" : t;
};

/** A friendly, stable first name for an agent id. */
export const nameFor = (id: string) => NAMES[parseInt(hash(id, 8), 16) % NAMES.length];

export class Sessions {
  readonly options: Required<SessionOptions>;
  readonly sessions = new Map<string, Session>();
  /** Agent ids in use, so two live sessions never share one. */
  readonly taken = new Set<string>();

  constructor(options: SessionOptions) {
    this.options = { private: false, subagents: true, idleMs: 60 * 60_000, ...options };
  }

  /** Agent ids that should be in the office now. */
  present(): string[] {
    return [...this.sessions.values()].flatMap((s) => [s.main.id, ...[...s.subs.values()].map((a) => a.id)]);
  }

  handle(h: Hook, now: number): ConnectorEvent[] {
    if (!h || typeof h.session_id !== "string" || typeof h.hook_event_name !== "string") return [];
    const out: ConnectorEvent[] = [];
    if (h.hook_event_name === "SessionEnd") return this.end(h.session_id);
    const s = this.session(h, now, out);
    s.seen = now;
    const sub = h.agent_id && this.options.subagents ? this.subagent(s, h, out) : null;
    const who = sub ?? s.main;
    const priv = this.options.private;

    switch (h.hook_event_name) {
      case "SessionStart":
        this.status(out, who, "idle", { activity: h.source === "resume" ? "Picking up where they left off" : "Settling in" });
        break;
      case "UserPromptSubmit": {
        s.prompts++;
        const title = priv ? `Prompt ${s.prompts}` : clip(firstLine(h.prompt), 90) || `Prompt ${s.prompts}`;
        who.task = { id: h.prompt_id || `${h.session_id}#${s.prompts}`, title };
        this.status(out, who, "working", { activity: "Thinking" });
        break;
      }
      case "PreToolUse":
        if (h.tool_name === "Agent" || h.tool_name === "Task") s.delegated.push(clip(h.tool_input?.description, 60));
        this.status(out, who, "working", { tool: toolLabel(h.tool_name), activity: describe(h, priv) });
        break;
      case "PostToolUse":
      case "PostToolUseFailure":
      case "PermissionDenied":
        // After a permission prompt, Claude carries on.
        if (who.state === "waiting") this.status(out, who, "working", { activity: "Back to work" });
        break;
      case "PermissionRequest":
        this.status(out, who, "waiting", {
          ask: { id: h.tool_use_id || `${h.session_id}:${now}`, title: `Allow ${toolLabel(h.tool_name) || "a tool"}?`, detail: describe(h, priv) },
        });
        break;
      case "Notification":
        if (h.notification_type === "permission_prompt" && who.state !== "waiting") {
          this.status(out, who, "waiting", { ask: { id: `${h.session_id}:perm`, title: clip(h.message, 120) || "Needs your permission" } });
        } else if (h.notification_type === "agent_needs_input" || h.notification_type === "elicitation_dialog") {
          this.status(out, who, "waiting", { ask: { id: `${h.session_id}:input`, title: clip(h.message, 120) || "Needs your input" } });
        }
        break;
      case "Stop":
        if (who.task) out.push({ type: "task.done", agent: who.id, task: who.task });
        who.task = null;
        this.status(out, who, "idle", { activity: "Waiting for the next prompt" });
        break;
      case "StopFailure":
        this.status(out, who, "failed", { error: ERRORS[h.error ?? ""] ?? (clip(h.error, 120) || "The turn failed") });
        break;
      case "Interrupt":
        who.task = null;
        this.status(out, who, "idle", { activity: "Interrupted" });
        break;
      case "PreCompact":
        this.status(out, who, who.state === "idle" ? "idle" : "working", { activity: "Tidying up the conversation" });
        break;
      case "SubagentStop":
        if (sub) {
          if (sub.task) out.push({ type: "task.done", agent: sub.id, task: sub.task });
          out.push({ type: "agent.bye", agent: sub.id });
          s.subs.delete(h.agent_id!);
          this.taken.delete(sub.id);
        }
        break;
    }
    return out;
  }

  /** Sessions quiet for too long leave (a closed terminal sends no SessionEnd). */
  sweep(now: number): ConnectorEvent[] {
    const out: ConnectorEvent[] = [];
    for (const [id, s] of this.sessions) if (now - s.seen > this.options.idleMs) out.push(...this.end(id));
    return out;
  }

  /** Forget what was sent, so the next events re-introduce everyone (e.g. after the office restarts). */
  resend(): ConnectorEvent[] {
    const out: ConnectorEvent[] = [];
    for (const s of this.sessions.values()) {
      for (const a of [s.main, ...s.subs.values()]) {
        out.push(this.hello(a.id, s, a === s.main ? null : a));
        const last = a.last ? (JSON.parse(a.last) as ConnectorEvent) : null;
        if (last) out.push(last);
      }
    }
    return out;
  }

  private end(sessionId: string): ConnectorEvent[] {
    const s = this.sessions.get(sessionId);
    if (!s) return [];
    this.sessions.delete(sessionId);
    const out: ConnectorEvent[] = [];
    for (const a of [...s.subs.values(), s.main]) {
      this.taken.delete(a.id);
      out.push({ type: "agent.bye", agent: a.id });
    }
    return out;
  }

  private session(h: Hook, now: number, out: ConnectorEvent[]): Session {
    let s = this.sessions.get(h.session_id);
    if (s) return s;
    // Same folder, same agent, so experience builds up across sessions.
    const cwd = h.cwd || "unknown";
    const project = base(cwd) || "home";
    const projectId = `${slug(project)}-${hash(cwd)}`;
    const id = this.claim(projectId);
    s = { main: { id, boss: id === projectId ? undefined : projectId, task: null, last: "", state: "idle" }, project, seen: now, prompts: 0, subs: new Map(), delegated: [] };
    this.sessions.set(h.session_id, s);
    out.push(this.hello(id, s, null));
    return s;
  }

  private subagent(s: Session, h: Hook, out: ConnectorEvent[]): Agent {
    let a = s.subs.get(h.agent_id!);
    if (a) return a;
    // Keyed by type, not run, so the office reuses the same helper instead of hiring a new one every time.
    const id = this.claim(`${s.main.id}/${slug(h.agent_type || "helper")}`);
    const what = s.delegated.shift();
    a = { id, boss: s.main.id, task: what || h.agent_type ? { id: h.agent_id!, title: what || `${h.agent_type} task` } : null, last: "", state: "idle" };
    s.subs.set(h.agent_id!, a);
    out.push(this.hello(id, s, h.agent_type || "helper"));
    this.status(out, a, "working", { activity: what ? `On it: ${what}` : "On it" });
    return a;
  }

  private hello(id: string, s: Session, subType: string | Agent | null): ConnectorEvent {
    const type = typeof subType === "string" ? subType : subType ? id.split("/").pop()!.replace(/~\d+$/, "") : null;
    const host = type ? s.main.id : s.main.boss;
    return {
      type: "agent.hello",
      agent: id,
      name: nameFor(id.replace(/~\d+$/, "")),
      role: type ? `${type} helper` : `Claude Code · ${s.project}`,
      persona: personaFor(type),
      team: this.options.team,
      ...(host ? { reportsTo: host, meetingHelper: true, temporary: true } : {}),
    };
  }

  /** The first free id: base, then base~2, base~3… */
  private claim(base: string): string {
    let id = base;
    for (let n = 2; this.taken.has(id); n++) id = `${base}~${n}`;
    this.taken.add(id);
    return id;
  }

  private status(out: ConnectorEvent[], a: Agent, state: Agent["state"], extra: { tool?: string; activity?: string; ask?: { id: string; title: string; detail?: string }; error?: string }) {
    const ev: ConnectorEvent = {
      type: "agent.status", agent: a.id, state,
      ...(a.task && state !== "idle" ? { task: a.task } : {}),
      // A helper works with the session that started it, so the office sends them to a meeting room.
      ...(a.boss && state === "working" ? { with: [a.boss] } : {}),
      ...(extra.tool ? { tool: extra.tool } : {}),
      ...(extra.activity ? { activity: extra.activity } : {}),
      ...(extra.ask ? { ask: extra.ask.detail ? extra.ask : { id: extra.ask.id, title: extra.ask.title } } : {}),
      ...(extra.error ? { error: extra.error } : {}),
    };
    const key = JSON.stringify(ev);
    a.state = state;
    if (key === a.last) return;
    a.last = key;
    out.push(ev);
  }
}

function firstLine(s: unknown): string {
  return String(s ?? "").split("\n").map((l) => l.trim()).find(Boolean) ?? "";
}

/** "Bash", or for MCP tools "github: create_issue". */
export function toolLabel(name: string | undefined): string {
  if (!name) return "";
  const mcp = name.match(/^mcp__(.+?)__(.+)$/);
  return mcp ? `${mcp[1]}: ${mcp[2]}` : name;
}

/** A short, human line about a tool call. Private mode says only what kind of thing it is. */
export function describe(h: Hook, priv: boolean): string {
  const i = h.tool_input ?? {};
  const file = base(i.file_path ?? i.notebook_path);
  switch (h.tool_name) {
    case "Bash": return priv ? "Running a command" : clip(i.description || firstLine(i.command), 70);
    case "Read": return priv ? "Reading a file" : `Reading ${file}`;
    case "Edit": case "MultiEdit": return priv ? "Editing a file" : `Editing ${file}`;
    case "Write": return priv ? "Writing a file" : `Writing ${file}`;
    case "NotebookEdit": return priv ? "Editing a notebook" : `Editing ${file}`;
    case "Grep": return priv ? "Searching the code" : clip(`Searching for ${i.pattern}`, 70);
    case "Glob": return priv ? "Looking for files" : clip(`Looking for ${i.pattern}`, 70);
    case "WebFetch": {
      let host = "";
      try { host = new URL(String(i.url)).host; } catch { /* not a URL */ }
      return priv || !host ? "Reading a web page" : `Reading ${host}`;
    }
    case "WebSearch": return priv ? "Searching the web" : clip(`Searching the web: ${i.query}`, 70);
    case "Agent": case "Task": return priv ? "Delegating" : clip(`Delegating: ${i.description}`, 70);
    case "TodoWrite": case "TaskCreate": case "TaskUpdate": return "Planning";
    default: return toolLabel(h.tool_name) ? `Using ${toolLabel(h.tool_name)}` : "Working";
  }
}

/** Sessions are coders; helpers get the persona that fits what they do. */
export function personaFor(subagentType: string | null): string {
  const t = (subagentType ?? "").toLowerCase();
  if (/explore|research|search|investigat/.test(t)) return "researcher";
  if (/plan|architect|lead/.test(t)) return "lead";
  if (/review|test|qa|verif/.test(t)) return "tester";
  if (/doc|writ|copy/.test(t)) return "writer";
  if (/design|ui|ux/.test(t)) return "designer";
  if (/data|analy/.test(t)) return "analyst";
  return "coder";
}
