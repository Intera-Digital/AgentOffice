/**
 * Owns office.yaml: loads it, writes auto-registered agents back into it
 * (keeping your comments and ordering), and reloads it when you edit it.
 */
import { EventEmitter } from "node:events";
import { existsSync, readFileSync, renameSync, watch, writeFileSync, type FSWatcher } from "node:fs";
import { dirname, resolve } from "node:path";
import { Document, isMap, isSeq, parseDocument } from "yaml";
import { LEGACY_TRAITS } from "../appearance/personality.ts";
import { ConfigError, generateTraits, generateManager, generateOwner, normaliseConfig, type AgentConfig, type OfficeConfig } from "./schema.ts";

const STARTER = `# Agent Office configuration.
#
# Agents that connectors report are added under "agents" automatically, with a
# generated look and personality. Edit anything you like: the server reloads
# this file when it changes, and an agent keeps its look between visits.

office:
  name: Agent Office
  # timezone: Europe/London   # clock and daylight; defaults to the server's
  speed: 1.9                  # walking speed, tiles per second
  pet: cat                    # cat, dog, both or none
  visitors: 10                # a courier or guest about every 10 minutes; 0 = none
  seasonal: true              # decorations by the calendar; false, or christmas / halloween / valentine to force one
  # manager:                  # who runs reception; generated on first start, false for nobody
  #   name: Pat
  #   look: { ... }           # same as an agent's look
  # owner:                    # you, at your desk in the corner office; generated on first start
  #   name: You
  #   look: { ... }

server:
  host: 127.0.0.1             # 0.0.0.0 to accept clients and connectors from other machines
  port: 4300
  stateFile: office.state.json
  # tls:                      # serve https/wss (paths relative to this file)
  #   cert: cert.pem
  #   key: key.pem

clients:
  # password: change-me       # clients must enter this to watch; unset = open

connectors:
  tokens: []                  # bearer tokens connectors must send; empty = open
  autoRegister: true          # add new agents to this file
  presenceTimeout: 90         # seconds of silence before a source's agents leave

# Personas set what kind of worker an agent is: what they say around the office
# and the emotes over their heads. Built in: coder, writer, analyst, tester,
# designer, researcher, ops, lead, generalist. New agents get one from their
# role. Change a built-in or add your own here:
#
#   personas:
#     sales:
#       label: Sales
#       match: "sales|account exec"   # roles that get it (regular expression)
#       work: ["Following up.", "Updating the CRM."]
#       chat: ["Big call this afternoon."]
#       done: ["Closed it!"]
#       stuck: ["They've gone quiet."]
#       emotes: [chart, note]         # idea code gear pen book chart clipboard bug flask palette search note cup heart star
personas: {}

# Keyed by "source:agentId".
#
#   dummy:ada:
#     name: Ada
#     gender: female         # male or female, used for random names and looks
#     source: dummy
#     role: Backend engineer
#     team: Platform          # shared pod of desks; defaults to the source
#     lead: true              # sits at the head of the pod, gets asked for help
#     persona: coder          # see personas above
#     reportsTo: dummy:mara   # who this agent asks when blocked
#     traits: [Quiet, Curious]
#     likes: { coffee: 5, nap: 0 }
#     lines: ["Ship it."]     # replaces trait lines in speech bubbles
#     hidden: false
#     look:
#       skin: 3               # 1–6 or "#hex"
#       hair: auburn          # black plum brown auburn ginger blonde grey red, or "#hex"
#       hairStyle: bun        # bun beanie fluff bob short long cap mohawk bald
#       shirt: teal           # red teal yellow purple blue orange green pink cream charcoal
#       pants: navy           # navy plum charcoal denim brown
#       hat: red              # for beanie and cap
#       glasses: false
#       beard: false
agents: {}
`;

export interface ConfigStoreEvents {
  change: [OfficeConfig];
  warning: [string];
  error: [Error];
}

export class ConfigStore extends EventEmitter<ConfigStoreEvents> {
  readonly path: string;
  config!: OfficeConfig;
  private doc!: Document;
  private lastWritten = "";
  private invalidFile = false;
  private writeTimer: NodeJS.Timeout | null = null;
  private watcher: FSWatcher | null = null;
  private reloadTimer: NodeJS.Timeout | null = null;

  constructor(path: string) {
    super();
    this.path = resolve(path);
  }

  /** Resolve a path given in the config relative to the YAML file. */
  relative(p: string): string {
    return resolve(dirname(this.path), p);
  }

  /** Load the file, creating a commented starter if it does not exist. */
  load(): OfficeConfig {
    if (!existsSync(this.path)) {
      writeFileSync(this.path, STARTER);
      this.emit("warning", `Created ${this.path}`);
    }
    const text = readFileSync(this.path, "utf8");
    this.apply(text);
    this.migratePersonalities();
    if (this.config.office.manager === undefined) {
      const manager = generateManager();
      this.config.office.manager = manager;
      this.doc.setIn(["office", "manager"], this.doc.createNode(manager));
      const look = this.doc.getIn(["office", "manager", "look"]) as { flow?: boolean } | undefined;
      if (look) look.flow = true;
      const traits = this.doc.getIn(["office", "manager", "traits"]) as { flow?: boolean } | undefined;
      if (traits) traits.flow = true;
      this.writeNow();
      this.emit("warning", `Hired ${manager.name} to run reception (office.manager in ${this.path})`);
    }
    if (!this.config.office.owner) {
      const owner = generateOwner();
      this.config.office.owner = owner;
      this.doc.setIn(["office", "owner"], this.doc.createNode(owner));
      const look = this.doc.getIn(["office", "owner", "look"]) as { flow?: boolean } | undefined;
      if (look) look.flow = true;
      this.writeNow();
    }
    return this.config;
  }

  /** Run only at startup. Replaced tags are never drawn again. */
  private migratePersonalities(): void {
    let changed = 0;
    for (const [key, agent] of Object.entries(this.config.agents)) {
      const entry = this.doc.getIn(["agents", key]);
      if (!isMap(entry)) continue;
      const oldString = typeof entry.get("personality") === "string";
      const tags = agent.traits ?? [];
      const keep = tags.filter(tag => !Object.hasOwn(LEGACY_TRAITS, tag));
      if (typeof entry.get("traits") === "string" || keep.length !== tags.length || (oldString && !tags.length)) {
        agent.traits = generateTraits(key, keep);
        const node = this.doc.createNode(agent.traits);
        if (isSeq(node)) node.flow = true;
        entry.set("traits", node);
      } else if (!oldString) continue;
      if (oldString) entry.delete("personality");
      changed++;
    }
    if (changed) {
      this.writeNow();
      this.emit("warning", `Migrated personalities for ${changed} agents in ${this.path}`);
    }
  }

  private apply(text: string): void {
    const doc = parseDocument(text);
    if (doc.errors.length) throw new ConfigError(`${this.path}: ${doc.errors[0].message}`);
    const warnings: string[] = [];
    const config = normaliseConfig(doc.toJS(), (w) => warnings.push(w));
    this.invalidFile = false;
    this.doc = doc;
    this.config = config;
    this.lastWritten = text;
    for (const w of warnings) this.emit("warning", w);
  }

  /** Reload on edits. Our own writes are ignored. */
  watch(): void {
    if (this.watcher) return;
    // Watch the directory: editors often replace the file rather than write to it.
    this.watcher = watch(dirname(this.path), (_event, name) => {
      if (name && resolve(dirname(this.path), name.toString()) !== this.path) return;
      if (this.reloadTimer) clearTimeout(this.reloadTimer);
      this.reloadTimer = setTimeout(() => this.reload(), 150);
    });
  }

  private reload(): void {
    let text: string;
    try {
      text = readFileSync(this.path, "utf8");
    } catch {
      return; // mid-save; the next event will catch it
    }
    if (text === this.lastWritten) return;
    try {
      this.apply(text);
      this.emit("change", this.config);
    } catch (err) {
      this.invalidFile = true;
      this.lastWritten = text; // don't retry the same broken text
      this.emit("error", err instanceof Error ? err : new Error(String(err)));
    }
  }

  /** Add a new agent to the config and schedule a write. */
  register(key: string, agent: AgentConfig): void {
    this.config.agents[key] = agent;
    let agents = this.doc.get("agents");
    if (!isMap(agents)) {
      this.doc.set("agents", this.doc.createNode({}));
      agents = this.doc.get("agents");
    }
    if (isMap(agents)) {
      agents.flow = false;
      const node = this.doc.createNode(agent);
      // Keep the look block compact: one line per agent is easier to scan.
      for (const field of ["look", "traits", "likes"]) {
        const child = (node as { get?: (k: string) => { flow?: boolean } | undefined }).get?.(field);
        if (child) child.flow = true;
      }
      agents.set(key, node);
    }
    this.scheduleWrite();
  }

  /** Remember connector ownership even on a subsequent presence-only reconnect. */
  lockName(key: string): void {
    const agent = this.config.agents[key];
    if (!agent || agent.nameLocked) return;
    this.doc.setIn(["agents", key, "nameLocked"], true);
    agent.nameLocked = true;
    this.scheduleWrite();
  }

  /** Commit just the edited fields, preserving comments and pending registrations. */
  editAgent(key: string, fields: Pick<AgentConfig, "name" | "gender" | "look" | "deskStyle">, base: AgentConfig): void {
    if (this.invalidFile || readFileSync(this.path, "utf8") !== this.lastWritten) {
      throw new ConfigError("office.yaml has changed. Check the file and try again.");
    }
    const doc = this.doc.clone();
    if (!doc.hasIn(["agents", key])) doc.setIn(["agents", key], doc.createNode(base));
    for (const [field, value] of Object.entries(fields)) {
      const node = doc.createNode(value);
      if (isMap(node)) node.flow = true;
      doc.setIn(["agents", key, field], node);
    }
    const text = doc.toString({ lineWidth: 0 });
    const tmp = this.path + ".tmp";
    writeFileSync(tmp, text);
    renameSync(tmp, this.path);
    this.doc = doc;
    this.lastWritten = text;
    this.config.agents[key] = { ...base, ...fields };
  }

  private scheduleWrite(): void {
    if (this.writeTimer) return;
    this.writeTimer = setTimeout(() => this.writeNow(), 500);
  }

  writeNow(): void {
    if (this.writeTimer) clearTimeout(this.writeTimer);
    this.writeTimer = null;
    const text = this.doc.toString({ lineWidth: 0 });
    if (text === this.lastWritten) return;
    try {
      const tmp = `${this.path}.tmp`;
      writeFileSync(tmp, text);
      renameSync(tmp, this.path);
      this.lastWritten = text;
    } catch (err) {
      this.emit("error", err instanceof Error ? err : new Error(String(err)));
    }
  }

  close(): void {
    this.writeNow();
    this.watcher?.close();
    this.watcher = null;
  }
}
