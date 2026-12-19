/**
 * Connects the outside world to the office: validates connector batches,
 * looks agents up in office.yaml (adding new ones), tracks which sources are
 * alive, and applies config edits to the running office.
 */
import {
  AGENT_STATES,
  PROTOCOL_VERSION,
  type AgentState,
  type ConnectorEvent,
  type EventBatchResult,
  isDeskStyle, type EditAgent,
  type HelloEvent,
  type SourceView,
  type TaskRef,
} from "@agent-office/protocol";
import { validAppearance } from "@agent-office/protocol/appearance";
import { likesFor, linesFor, MANAGER_LINES, TRAITS } from "./appearance/personality.ts";
import { mergePersonas, personaForRole } from "./appearance/personas.ts";
import type { ConfigStore } from "./config/store.ts";
import { ConfigError, agentKey, generateAgent, resolveLook, type AgentConfig, type OfficeConfig } from "./config/schema.ts";
import type { Office, OfficeSettings, Profile } from "./sim/office.ts";
import type { Logger } from "./util/log.ts";

const OPS: AgentConfig = { name: "Sam", source: "Facilities", role: "Site reliability engineer", persona: "ops", team: "Operations" };
// Older Paperclip registrations only recorded the source and display name.
function nameLocked(key: string, cfg: AgentConfig): boolean {
  return cfg.nameLocked ?? (cfg.source.toLowerCase() === "paperclip" && cfg.name !== key.slice(key.indexOf(":") + 1));
}

const MAX_EVENTS = 1000;
const NAME = /^[\w.@:/-]{1,120}$/;

interface Source {
  lastSeen: number;
  agents: Set<string>;
  online: boolean;
}

export class Hub {
  private sources = new Map<string, Source>();
  /** Connector-supplied links, not worth persisting in YAML. */
  private urls = new Map<string, string>();

  private readonly store: ConfigStore;
  private readonly office: Office;
  private readonly log: Logger;

  /** One-off agents (HelloEvent.temporary): not in office.yaml. */
  private readonly temporary = new Map<string, AgentConfig>();
  private readonly meetingHosts = new Map<string, string>();

  constructor(store: ConfigStore, office: Office, log: Logger) {
    this.store = store;
    this.office = office;
    this.log = log;
    this.office.keepDesks(this.knownAgents(store.config), store.config.agents);
    this.staffOps();
  }

  /** Agents in office.yaml (and not hidden): their desks are kept while they're out. */
  private knownAgents(config: OfficeConfig): Set<string> {
    return new Set(["@ops", ...Object.entries(config.agents).filter(([, a]) => !a.hidden).map(([key]) => key)]);
  }

  staffOps(): void {
    if (this.config.uptimeKumaToken || this.office.monitors.length) {
      this.office.admit("@ops", this.profile("@ops", this.config.agents["@ops"] ?? OPS));
    }
  }

  get config(): OfficeConfig {
    return this.store.config;
  }

  // ─── Connector input ───────────────────────────────────────────────────────

  ingest(body: unknown, now: number): EventBatchResult {
    if (!body || typeof body !== "object") return { ok: false, accepted: 0, errors: ["Body must be a JSON object"] };
    const { source, events, present, protocol } = body as Record<string, unknown>;
    if (protocol != null && protocol !== PROTOCOL_VERSION) {
      return { ok: false, accepted: 0, errors: [`Connector speaks protocol ${protocol}; this server speaks ${PROTOCOL_VERSION}. Upgrade the older one.`] };
    }
    if (typeof source !== "string" || !NAME.test(source)) {
      return { ok: false, accepted: 0, errors: ["\"source\" must be 1–120 characters of letters, digits and . @ : / _ -"] };
    }
    if (events != null && !Array.isArray(events)) return { ok: false, accepted: 0, errors: ["\"events\" must be an array"] };
    const list = (events ?? []) as unknown[];
    if (list.length > MAX_EVENTS) return { ok: false, accepted: 0, errors: [`At most ${MAX_EVENTS} events per batch`] };

    this.office.now = now;
    const src = this.touch(source, now);
    const errors: string[] = [];
    let accepted = 0;

    list.forEach((raw, i) => {
      const problem = this.apply(source, raw as ConnectorEvent);
      if (problem) errors.push(`events[${i}]: ${problem}`);
      else accepted++;
    });

    if (Array.isArray(present)) {
      const roster = new Set(present.filter((id): id is string => typeof id === "string").map((id) => agentKey(source, id)));
      for (const key of roster) if (!this.office.has(key)) this.admit(source, key);
      for (const key of src.agents) if (!roster.has(key)) this.leave(source, key);
    }
    return { ok: errors.length === 0, accepted, ...(errors.length ? { errors } : {}) };
  }

  /** Apply one event. Returns an error message, or null. */
  private apply(source: string, ev: ConnectorEvent): string | null {
    if (!ev || typeof ev !== "object") return "not an object";
    if (typeof ev.agent !== "string" || !NAME.test(ev.agent)) return "\"agent\" must be an id string";
    const key = agentKey(source, ev.agent);

    if (ev.type === "agent.bye") {
      this.leave(source, key, ev.gone === true);
      return null;
    }
    if (ev.type === "agent.hello") {
      if (ev.url && typeof ev.url === "string") this.urls.set(key, ev.url);
      return this.admit(source, key, ev) ? null : this.unknownAgent(key);
    }
    if (!this.office.has(key) && !this.admit(source, key)) return this.unknownAgent(key);
    if (!this.office.has(key)) return null; // hidden in office.yaml

    switch (ev.type) {
      case "agent.status": {
        if (!AGENT_STATES.includes(ev.state)) return `"state" must be one of ${AGENT_STATES.join(", ")}`;
        const task = this.task(ev.task);
        if (ev.task && !task) return "\"task\" needs an id and a title";
        let ask = ev.ask && typeof ev.ask === "object" && ev.ask.title ? { ...ev.ask, id: String(ev.ask.id ?? ev.ask.title) } : undefined;
        if (ev.state === "waiting" && !ask) ask = { id: key, title: ev.activity || "Needs a decision" };
        const withKeys = Array.isArray(ev.with) ? ev.with.filter((w): w is string => typeof w === "string").slice(0, 20).map((w) => agentKey(source, w)) : undefined;
        this.office.status(key, { ...ev, state: ev.state as AgentState, task: task ?? undefined, ask, with: withKeys });
        return null;
      }
      case "agent.say":
        if (typeof ev.text !== "string" || !ev.text.trim()) return "\"text\" is required";
        this.office.say(key, ev.text);
        return null;
      case "task.done": {
        const task = this.task(ev.task);
        if (!task) return "\"task\" needs an id and a title";
        this.office.taskDone(key, task);
        return null;
      }
      case "task.handoff": {
        const task = this.task(ev.task);
        if (!task) return "\"task\" needs an id and a title";
        if (typeof ev.to !== "string") return "\"to\" must be an agent id";
        const to = agentKey(source, ev.to);
        if (!this.office.has(to)) this.admit(source, to);
        this.office.handoff(key, to, task);
        return null;
      }
      default:
        return `unknown event type "${(ev as { type?: unknown }).type}"`;
    }
  }

  private task(t: unknown): TaskRef | null {
    if (!t || typeof t !== "object") return null;
    const { id, title, url } = t as Record<string, unknown>;
    if (id == null || typeof title !== "string" || !title.trim()) return null;
    return { id: String(id), title, ...(typeof url === "string" ? { url } : {}) };
  }

  private unknownAgent(key: string): string {
    return `unknown agent "${key}" (add it to office.yaml or turn on connectors.autoRegister)`;
  }

  /** Make sure an agent is in office.yaml and in the office. False if refused. */
  private admit(source: string, key: string, hello?: HelloEvent): boolean {
    let cfg = this.config.agents[key] ?? this.temporary.get(key);
    const suppliedName = typeof hello?.name === "string" ? hello.name.trim().slice(0, 60) : undefined;
    const paperclip = source.toLowerCase() === "paperclip";
    if (!cfg) {
      if (!this.config.connectors.autoRegister) return false;
      cfg = generateAgent(key, {
        source,
        name: suppliedName,
        role: typeof hello?.role === "string" ? hello.role.slice(0, 60) : undefined,
        team: typeof hello?.team === "string" ? hello.team.slice(0, 60) : undefined,
        persona: typeof hello?.persona === "string" ? hello.persona : undefined,
        personas: this.config.personas,
      });
      if (paperclip || hello?.nameLocked === true) cfg.nameLocked = !!suppliedName;
      if (typeof hello?.reportsTo === "string") cfg.reportsTo = agentKey(source, hello.reportsTo);
      if (hello?.uniqueName === true) {
        const taken = new Set([...Object.values(this.config.agents), ...this.temporary.values()].map(a => a.name));
        const base = cfg.name.replace(/ \d+$/, "");
        for (let suffix = 2; taken.has(cfg.name); suffix++) cfg.name = `${base} ${suffix}`;
      }
      if (hello?.temporary === true) {
        // One-off: kept in memory only, and gone for good when it leaves.
        this.temporary.set(key, cfg);
      } else {
        this.store.register(key, cfg);
        this.log.info(`Registered ${key} as ${cfg.name} in office.yaml`);
      }
    } else if (suppliedName && (paperclip || hello?.nameLocked === true)) {
      if (this.temporary.has(key)) cfg.nameLocked = true;
      else this.store.lockName(key);
    }
    this.sources.get(source)?.agents.add(key);
    if (cfg.hidden) return true;
    if (hello?.meetingHelper === true && typeof hello.reportsTo === "string") {
      this.meetingHosts.set(key, agentKey(source, hello.reportsTo));
    }
    this.office.admit(key, this.profile(key, cfg));
    return true;
  }

  /** An agent leaves the office. Their desk is kept for them unless they're gone for good. */
  private leave(source: string, key: string, gone = false): void {
    this.sources.get(source)?.agents.delete(key);
    const temporary = this.temporary.delete(key);
    this.meetingHosts.delete(key);
    this.office.dismiss(key, gone || temporary);
  }

  private touch(name: string, now: number): Source {
    let src = this.sources.get(name);
    if (!src) {
      src = { lastSeen: now, agents: new Set(), online: true };
      this.sources.set(name, src);
      this.log.info(`Connector "${name}" connected`);
    } else if (!src.online) {
      this.log.info(`Connector "${name}" is back`);
    }
    src.lastSeen = now;
    src.online = true;
    return src;
  }

  /** The office-wide settings, including the manager dressed like an agent. */
  settings(config: OfficeConfig, timezone: string): OfficeSettings {
    const o = config.office;
    let manager: Profile | null = null;
    if (o.manager) {
      const traits = o.manager.traits?.length ? o.manager.traits : ["Always early", "Cat person"];
      manager = {
        name: o.manager.name, source: "office", role: "Office manager", team: "", lead: false, boss: null,
        look: resolveLook("office:manager", o.manager.look), traits: traits.slice(0, 4),
        likes: likesFor(traits), lines: o.manager.lines?.length ? o.manager.lines : MANAGER_LINES, url: null,
        persona: { ...mergePersonas(config.personas).get("generalist")!, id: "manager", label: "Office manager", work: o.manager.lines?.length ? o.manager.lines : MANAGER_LINES, chat: o.manager.lines?.length ? o.manager.lines : MANAGER_LINES, emotes: ["heart", "cup", "note"] },
      };
    }
    const generalist = mergePersonas(config.personas).get("generalist")!;
    const owner: Profile = {
      name: o.owner?.name ?? "You", source: "office", role: "Your office", team: "", lead: false, boss: null,
      look: resolveLook("office:owner", o.owner?.look), traits: [], likes: likesFor([]), lines: [], url: null,
      persona: { ...generalist, id: "owner", label: "You", work: [], chat: [], done: [], stuck: [], emotes: [] },
    };
    return { name: o.name, timezone, speed: o.speed, pet: o.pet, visitors: o.visitors, seasonal: o.seasonal, manager, owner };
  }

  /** Everything the office needs, from the YAML entry. */
  profile(key: string, cfg: AgentConfig): Profile {
    const traits = cfg.traits?.length ? cfg.traits : generateAgent(key, { source: cfg.source }).traits!;
    const personas = mergePersonas(this.config.personas);
    const base = personas.get(cfg.persona ?? personaForRole(cfg.role, personas))!;
    // Lines set for this agent in office.yaml are all they say.
    const persona = cfg.lines?.length ? { ...base, work: cfg.lines, chat: cfg.lines } : base;
    return {
      persona,
      name: cfg.name,
      nameLocked: nameLocked(key, cfg),
      deskStyle: cfg.deskStyle ?? "auto",
      gender: cfg.gender,
      temporary: this.temporary.has(key) || undefined,
      source: cfg.source,
      role: cfg.role ?? "",
      team: cfg.team ?? cfg.source,
      lead: !!cfg.lead,
      boss: cfg.reportsTo ?? null,
      meetingHost: this.meetingHosts.get(key),
      look: resolveLook(key, cfg.look),
      traits: traits.slice(0, 4),
      likes: likesFor(traits, cfg.likes),
      lines: linesFor(traits.filter((t) => TRAITS[t]), cfg.lines),
      url: this.urls.get(key) ?? null,
    };
  }

  // ─── Housekeeping ──────────────────────────────────────────────────────────

  editAgent(edit: EditAgent): string | undefined {
    const { id, gender, look } = edit;
    if (gender !== undefined && gender !== "male" && gender !== "female") return "Choose Male or Female.";
    if (look !== undefined && !validAppearance(look)) return "Invalid appearance.";
    const base = this.config.agents[id] ?? this.temporary.get(id) ?? (id === "@ops" ? OPS : undefined);
    if (!base || !this.office.has(id)) return "This agent is no longer online.";
    const locked = nameLocked(id, base);
    if (locked && edit.name !== base.name) return "This name is managed by Paperclip.";
    const name = typeof edit.name === "string" ? edit.name.trim() : "";
    if (!locked && (!name || name.length > 60 || /[\x00-\x1f\x7f]/.test(name))) return "Enter a name of 1–60 characters.";
    const style = edit.deskStyle;
    if (style !== undefined && style !== "auto" && !isDeskStyle(style)) return "Invalid desk style.";
    const fields = { ...(style && { deskStyle: style }), name: locked ? base.name : name, ...(gender && { gender }), ...(look && { look }) };
    const updated = { ...base, ...fields };
    if (this.temporary.has(id)) this.temporary.set(id, updated);
    else {
      try { this.store.editAgent(id, fields, base); }
      catch (err) {
        this.log.error(String(err));
        return err instanceof ConfigError ? err.message : "Could not save office.yaml. Check the server log.";
      }
    }
    this.office.updateProfile(id, this.profile(id, updated));
  }

  deletePod(key: string, members: string[]): void {
    if (!this.office.deletePod(key, members)) return;
    // A repair in progress needs its engineer immediately. Otherwise the next
    // monitor heartbeat brings them back like a connector presence report.
    if (members.includes("@ops") && this.office.monitors.some(m => m.state === "repairing")) this.staffOps();
    for (const src of this.sources.values()) {
      for (const id of members) src.agents.delete(id);
    }
  }

  /** Sources that went quiet take their agents with them. */
  sweep(now: number): boolean {
    const timeout = this.config.connectors.presenceTimeout;
    let changed = false;
    for (const [name, src] of this.sources) {
      if (!src.online || !timeout || now - src.lastSeen < timeout) continue;
      src.online = false;
      changed = true;
      this.log.warn(`Connector "${name}" went quiet; its ${src.agents.size} agent(s) are leaving`);
      for (const key of [...src.agents]) this.leave(name, key);
    }
    return changed;
  }

  sourceViews(): SourceView[] {
    return [...this.sources].map(([name, s]) => ({ name, lastSeen: s.lastSeen, agents: s.agents.size, online: s.online }));
  }

  /** office.yaml changed on disk: restyle, regroup or remove agents to match. */
  reconfigure(config: OfficeConfig, timezone: string): void {
    this.office.setOffice(this.settings(config, timezone));
    for (const [source, src] of this.sources) {
      for (const key of [...src.agents]) {
        const cfg = config.agents[key] ?? this.temporary.get(key);
        if (!cfg) {
          // Deleted from the file while present: re-register (with a fresh look) or let it go.
          if (!this.admit(source, key)) this.leave(source, key, true);
        } else if (cfg.hidden) {
          this.office.dismiss(key, true);
        } else {
          this.office.admit(key, this.profile(key, cfg));
        }
      }
    }
    this.office.keepDesks(this.knownAgents(config), config.agents);
    this.staffOps();
  }
}
