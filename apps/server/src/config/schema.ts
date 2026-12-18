/**
 * The shape of office.yaml, its validation, and the generator that fills in a
 * look and personality for agents the server has never seen before.
 */
import type { HairStyle, Look, Season } from "@agent-office/protocol";
import { CLOTHES, HAIR, HAIR_STYLES, PANTS, SKIN, isHex, resolvePair, shade } from "../appearance/palette.ts";
import { ACTIVITIES, PERSONALITY_TAGS, TRAITS, type Activity } from "../appearance/personality.ts";
import { EMOTES, mergePersonas, personaForRole, type Emote, type PersonaConfig } from "../appearance/personas.ts";
import { seededRandom } from "../util/random.ts";

export interface LookConfig {
  /** 1–6, or a hex colour. */
  skin?: number | string;
  /** Palette name (black, plum, brown, auburn, ginger, blonde, grey, red) or hex. */
  hair?: string;
  hairStyle?: HairStyle;
  /** Palette name (red, teal, yellow, purple, blue, orange, green, pink, cream, charcoal) or hex. */
  shirt?: string;
  /** Palette name (navy, plum, charcoal, denim, brown) or hex. */
  pants?: string;
  /** Beanies and caps; same names as shirt. */
  hat?: string;
  glasses?: boolean;
  beard?: boolean;
}

export interface AgentConfig {
  name: string;
  source: string;
  role?: string;
  /** Agents with the same team share a pod of desks. Defaults to the source. */
  team?: string;
  /** Leads sit at the head of their team's pod and get asked for help. */
  lead?: boolean;
  /** coder, writer, analyst, tester, designer, researcher, ops, lead, generalist, or one under `personas`. */
  persona?: string;
  /** Full key (source:id) of the agent this one asks for help. */
  reportsTo?: string;
  traits?: string[];
  likes?: Partial<Record<Activity, number>>;
  lines?: string[];
  look?: LookConfig;
  /** Keep the agent out of the office without forgetting its look. */
  hidden?: boolean;
  /** Set when the agent was auto-registered. */
  firstSeen?: string;
}

/** Who runs the front desk. Generated on first start; edit freely. */
export interface ManagerConfig {
  name: string;
  traits?: string[];
  lines?: string[];
  look?: LookConfig;
}

/** You, at your desk in the corner office. */
export interface OwnerConfig {
  name: string;
  look?: LookConfig;
}

export type PetKind = "cat" | "dog" | "both" | "none";
export const PET_KINDS: readonly PetKind[] = ["cat", "dog", "both", "none"];
export const SEASONS: readonly Season[] = ["christmas", "halloween", "valentine"];

export interface OfficeConfig {
  uptimeKumaToken?: string;
  office: {
    name: string;
    /** IANA zone used for the clock and daylight; defaults to the server's. */
    timezone?: string;
    /** Walking speed in tiles per second. */
    speed: number;
    /** Office pets, one per 25 agents (max 6): cat, dog, both or none. */
    pet: PetKind;
    /** Average minutes between visitors (a courier or a guest). 0 = none. */
    visitors: number;
    /** Seasonal decorations: true follows the calendar, false turns them off, or name a season to force it. */
    seasonal: boolean | Season;
    /** The office manager at reception. false = no manager. Generated on first start. */
    manager?: ManagerConfig | false;
    /** You, in your office. Generated on first start. */
    owner?: OwnerConfig;
  };
  server: {
    host: string;
    port: number;
    /** Where runtime state (XP, desks, feed) is kept. Relative to the YAML file. */
    stateFile: string;
    /** PEM certificate and key paths (relative to the YAML file) to serve HTTPS/WSS. */
    tls?: { cert: string; key: string };
  };
  clients: {
    /** Password clients must give to watch the office. Unset or empty = open. */
    password?: string;
  };
  connectors: {
    /** Bearer tokens connectors must send. Empty = no auth. */
    tokens: string[];
    /** Add unknown agents to this file automatically. */
    autoRegister: boolean;
    /** Seconds without contact before a source's agents leave. 0 = never. */
    presenceTimeout: number;
  };
  /** Changes to the built-in personas, and new ones. */
  personas: Record<string, PersonaConfig>;
  /** Keyed by "source:agentId". */
  agents: Record<string, AgentConfig>;
}

export const DEFAULT_CONFIG: OfficeConfig = {
  office: { name: "Agent Office", speed: 1.9, pet: "cat", visitors: 10, seasonal: true },
  server: { host: "127.0.0.1", port: 4300, stateFile: "office.state.json" },
  clients: {},
  connectors: { tokens: [], autoRegister: true, presenceTimeout: 90 },
  personas: {},
  agents: {},
};

export const agentKey = (source: string, id: string) => `${source}:${id}`;

// ─── Validation ──────────────────────────────────────────────────────────────

export class ConfigError extends Error {}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * Turn parsed YAML into a complete config. Unknown values produce warnings
 * rather than failures so a typo never takes the office down.
 */
export function normaliseConfig(raw: unknown, warn: (msg: string) => void = () => {}): OfficeConfig {
  if (raw == null) raw = {};
  if (!isObj(raw)) throw new ConfigError("office.yaml must be a mapping at the top level");
  const office = isObj(raw.office) ? raw.office : {};
  const server = isObj(raw.server) ? raw.server : {};
  const connectors = isObj(raw.connectors) ? raw.connectors : {};
  const clients = isObj(raw.clients) ? raw.clients : {};
  const tls = isObj(server.tls) ? server.tls : null;
  const num = (v: unknown, d: number, min = 0) => (typeof v === "number" && v >= min ? v : d);
  const str = (v: unknown, d: string) => (typeof v === "string" && v.trim() ? v : d);

  const cfg: OfficeConfig = {
    uptimeKumaToken: str(raw.uptimeKumaToken, ""),
    office: {
      name: str(office.name, DEFAULT_CONFIG.office.name),
      timezone: typeof office.timezone === "string" ? office.timezone : undefined,
      speed: num(office.speed, DEFAULT_CONFIG.office.speed, 0.1),
      // `cats: false` is how older files turned pets off.
      pet: PET_KINDS.includes(office.pet as PetKind) ? (office.pet as PetKind) : office.cats === false ? "none" : "cat",
      visitors: office.visitors === false ? 0 : num(office.visitors, DEFAULT_CONFIG.office.visitors),
      seasonal: office.seasonal === false ? false : SEASONS.includes(office.seasonal as Season) ? (office.seasonal as Season) : true,
      ...(office.manager === false ? { manager: false as const } : isObj(office.manager) ? { manager: normaliseManager(office.manager, warn) } : {}),
      ...(isObj(office.owner) ? { owner: normaliseOwner(office.owner, warn) } : {}),
    },
    server: {
      host: str(server.host, DEFAULT_CONFIG.server.host),
      port: num(server.port, DEFAULT_CONFIG.server.port, 1),
      stateFile: str(server.stateFile, DEFAULT_CONFIG.server.stateFile),
      ...(tls && typeof tls.cert === "string" && typeof tls.key === "string" ? { tls: { cert: tls.cert, key: tls.key } } : {}),
    },
    clients: clients.password != null && String(clients.password) !== "" ? { password: String(clients.password) } : {},
    connectors: {
      tokens: Array.isArray(connectors.tokens) ? connectors.tokens.map(String).filter(Boolean) : [],
      autoRegister: connectors.autoRegister !== false,
      presenceTimeout: num(connectors.presenceTimeout, DEFAULT_CONFIG.connectors.presenceTimeout),
    },
    personas: normalisePersonas(raw.personas, warn),
    agents: {},
  };

  if (Array.isArray(clients.tokens)) warn("clients.tokens is no longer used; set clients.password instead");
  if (office.pet != null && !PET_KINDS.includes(office.pet as PetKind)) warn(`office.pet should be one of ${PET_KINDS.join(", ")}`);
  if (typeof office.seasonal === "string" && !SEASONS.includes(office.seasonal as Season)) {
    warn(`office.seasonal should be true, false or one of ${SEASONS.join(", ")}`);
  }
  if (tls && !cfg.server.tls) warn("server.tls needs both cert and key paths; serving plain HTTP");

  if (cfg.office.timezone) {
    try {
      new Intl.DateTimeFormat("en", { timeZone: cfg.office.timezone });
    } catch {
      warn(`office.timezone "${cfg.office.timezone}" is not a known time zone; using the server's`);
      cfg.office.timezone = undefined;
    }
  }

  const known = new Set(mergePersonas(cfg.personas).keys());
  const agents = raw.agents == null ? {} : raw.agents;
  if (!isObj(agents)) throw new ConfigError("agents must be a mapping of \"source:id\" to agent settings");
  for (const [key, value] of Object.entries(agents)) {
    if (!isObj(value)) {
      warn(`agents.${key} is not a mapping; skipped`);
      continue;
    }
    cfg.agents[key] = normaliseAgent(key, value, warn);
    const persona = cfg.agents[key].persona;
    if (persona && !known.has(persona)) {
      warn(`agents.${key}.persona: "${persona}" isn't a persona (use ${[...known].join(", ")}, or add it under personas)`);
      delete cfg.agents[key].persona;
    }
  }
  return cfg;
}

function normalisePersonas(raw: unknown, warn: (msg: string) => void): Record<string, PersonaConfig> {
  if (raw == null) return {};
  if (!isObj(raw)) {
    warn("personas must be a mapping of persona name to settings");
    return {};
  }
  const out: Record<string, PersonaConfig> = {};
  for (const [id, value] of Object.entries(raw)) {
    if (!isObj(value)) {
      warn(`personas.${id} is not a mapping; skipped`);
      continue;
    }
    const p: PersonaConfig = {};
    if (typeof value.label === "string") p.label = value.label;
    for (const f of ["work", "chat", "done", "stuck"] as const) if (Array.isArray(value[f])) p[f] = (value[f] as unknown[]).map(String);
    if (Array.isArray(value.emotes)) {
      p.emotes = value.emotes.map(String);
      for (const e of p.emotes) if (!EMOTES.includes(e as Emote)) warn(`personas.${id}.emotes: "${e}" isn't an emote (use ${EMOTES.join(", ")})`);
    }
    if (typeof value.match === "string") {
      try {
        new RegExp(value.match, "i");
        p.match = value.match;
      } catch {
        warn(`personas.${id}.match is not a valid regular expression`);
      }
    }
    out[id] = p;
  }
  return out;
}

function normaliseOwner(m: Record<string, unknown>, warn: (msg: string) => void): OwnerConfig {
  const out: OwnerConfig = { name: typeof m.name === "string" && m.name.trim() ? m.name : "You" };
  if (isObj(m.look)) out.look = normaliseLook(m.look, "office.owner.look", warn);
  return out;
}

function normaliseManager(m: Record<string, unknown>, warn: (msg: string) => void): ManagerConfig {
  const out: ManagerConfig = { name: typeof m.name === "string" && m.name.trim() ? m.name : "Office manager" };
  if (Array.isArray(m.traits)) out.traits = m.traits.map(String);
  if (Array.isArray(m.lines)) out.lines = m.lines.map(String);
  if (isObj(m.look)) out.look = normaliseLook(m.look, "office.manager.look", warn);
  return out;
}

function normaliseAgent(key: string, a: Record<string, unknown>, warn: (msg: string) => void): AgentConfig {
  const at = (field: string) => `agents.${key}.${field}`;
  const sep = key.indexOf(":");
  const source = typeof a.source === "string" ? a.source : sep > 0 ? key.slice(0, sep) : "manual";
  const out: AgentConfig = {
    name: typeof a.name === "string" && a.name.trim() ? a.name : sep > 0 ? key.slice(sep + 1) : key,
    source,
  };
  for (const f of ["role", "team", "reportsTo", "firstSeen", "persona"] as const) if (typeof a[f] === "string") out[f] = a[f] as string;
  if (a.lead === true) out.lead = true;
  if (a.hidden === true) out.hidden = true;
  if (Array.isArray(a.traits)) {
    out.traits = a.traits.map(String);
    for (const t of out.traits) if (!TRAITS[t]) warn(`${at("traits")}: "${t}" is not a known trait (it is shown, but has no effect)`);
  }
  if (isObj(a.likes)) {
    out.likes = {};
    for (const [k, v] of Object.entries(a.likes)) {
      if (!ACTIVITIES.includes(k as Activity)) warn(`${at("likes")}: unknown activity "${k}" (use ${ACTIVITIES.join(", ")})`);
      else if (typeof v === "number") out.likes[k as Activity] = v;
    }
  }
  if (Array.isArray(a.lines)) out.lines = a.lines.map(String);
  if (isObj(a.look)) out.look = normaliseLook(a.look, at("look"), warn);
  return out;
}

function normaliseLook(l: Record<string, unknown>, at: string, warn: (msg: string) => void): LookConfig {
  const look: LookConfig = {};
  if (typeof l.skin === "number" && l.skin >= 1 && l.skin <= SKIN.length) look.skin = Math.round(l.skin);
  else if (isHex(l.skin)) look.skin = l.skin;
  else if (l.skin != null) warn(`${at}.skin should be 1–${SKIN.length} or a hex colour`);
  const named = (field: "hair" | "shirt" | "pants" | "hat", table: Record<string, unknown>) => {
    const v = l[field];
    if (v == null) return;
    if (isHex(v) || (typeof v === "string" && v.toLowerCase() in table)) look[field] = v as string;
    else warn(`${at}.${field}: "${String(v)}" is not one of ${Object.keys(table).join(", ")} or a hex colour`);
  };
  named("hair", HAIR);
  named("shirt", CLOTHES);
  named("pants", PANTS);
  named("hat", CLOTHES);
  if (typeof l.hairStyle === "string") {
    if (HAIR_STYLES.includes(l.hairStyle as HairStyle)) look.hairStyle = l.hairStyle as HairStyle;
    else warn(`${at}.hairStyle: "${l.hairStyle}" is not one of ${HAIR_STYLES.join(", ")}`);
  }
  if (typeof l.glasses === "boolean") look.glasses = l.glasses;
  if (typeof l.beard === "boolean") look.beard = l.beard;
  return look;
}

// ─── Generation ──────────────────────────────────────────────────────────────

/** Use the same draw for migrated agents and new registrations. */
export function generateTraits(key: string, keep: string[] = []): string[] {
  const rand = seededRandom(`traits:${key}`);
  const count = rand() < 0.5 ? 2 : 3;
  const traits = [...new Set(keep)];
  while (traits.length < count) {
    const available = Object.keys(PERSONALITY_TAGS).filter(tag =>
      !traits.includes(tag) && !(tag === "Quiet" && traits.includes("Loud")) &&
      !(tag === "Loud" && traits.includes("Quiet")));
    traits.push(available[Math.floor(rand() * available.length)]);
  }
  return traits;
}

/**
 * A complete, deterministic look and personality for a key. Written into the
 * YAML when an agent first appears, so it stays the same even if this
 * generator changes later.
 */
export function generateAgent(key: string, details: { name?: string; role?: string; team?: string; source: string; persona?: string; personas?: Record<string, PersonaConfig> }): AgentConfig {
  const rand = seededRandom(key);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(rand() * list.length)];
  const hairStyle = pick(HAIR_STYLES);
  const look: LookConfig = {
    skin: 1 + Math.floor(rand() * SKIN.length),
    hair: pick(Object.keys(HAIR)),
    hairStyle,
    shirt: pick(Object.keys(CLOTHES)),
    pants: pick(Object.keys(PANTS)),
    hat: pick(Object.keys(CLOTHES)),
    glasses: rand() < 0.28,
    beard: rand() < 0.22 && !["bun", "bob", "long"].includes(hairStyle),
  };
  const sep = key.indexOf(":");
  const agent: AgentConfig = {
    name: details.name || (sep > 0 ? key.slice(sep + 1) : key),
    source: details.source,
  };
  if (details.role) agent.role = details.role;
  if (details.team) agent.team = details.team;
  const personas = mergePersonas(details.personas);
  agent.persona = details.persona && personas.has(details.persona) ? details.persona : personaForRole(details.role, personas);
  agent.traits = generateTraits(key);
  agent.look = look;
  agent.firstSeen = new Date().toISOString();
  return agent;
}

const MANAGER_NAMES = ["Pat", "Morgan", "Rosa", "Dev", "Imogen", "Hal", "Bea", "Tomasz", "Yemi", "Greta", "Lou", "Sunil"];

/** A new office manager: a random name and look, written into the YAML on first start. */
export function generateManager(seed = `${Date.now()}-${Math.random()}`): ManagerConfig {
  const rand = seededRandom(`manager:${seed}`);
  const base = generateAgent(`office:manager:${seed}`, { source: "office" });
  return {
    name: MANAGER_NAMES[Math.floor(rand() * MANAGER_NAMES.length)],
    traits: base.traits,
    look: { ...base.look, shirt: ["cream", "charcoal", "teal", "purple"][Math.floor(rand() * 4)] },
  };
}

/** You: a look of your own, written into the YAML on first start so you can change it. */
export function generateOwner(seed = `${Date.now()}-${Math.random()}`): OwnerConfig {
  const base = generateAgent(`office:owner:${seed}`, { source: "office" });
  return { name: "You", look: base.look };
}

/** Turn a look from the YAML (names, partial) into the client's resolved colours. */
export function resolveLook(key: string, cfg: LookConfig = {}): Look {
  // Fill gaps from the generator so a hand-written partial look still works.
  const base = generateAgent(key, { source: "" }).look!;
  const skinValue = cfg.skin ?? base.skin!;
  const skin: readonly [string, string] = typeof skinValue === "number" ? SKIN[skinValue - 1] : [skinValue, shade(skinValue, 0.12)];
  const hair = resolvePair(HAIR, cfg.hair) ?? resolvePair(HAIR, base.hair)!;
  const shirt = resolvePair(CLOTHES, cfg.shirt) ?? resolvePair(CLOTHES, base.shirt)!;
  const hat = resolvePair(CLOTHES, cfg.hat) ?? resolvePair(CLOTHES, base.hat)!;
  const pantsValue = cfg.pants ?? base.pants!;
  const pants = isHex(pantsValue) ? pantsValue : PANTS[String(pantsValue).toLowerCase()] ?? PANTS.navy;
  return {
    skin: skin[0],
    skin2: skin[1],
    hair: hair[0],
    hair2: hair[1],
    shirt: shirt[0],
    shirt2: shirt[1],
    pants,
    hat: hat[0],
    style: cfg.hairStyle ?? base.hairStyle!,
    glasses: cfg.glasses ?? base.glasses!,
    beard: cfg.beard ?? base.beard!,
  };
}
