/**
 * The shape of office.yaml, its validation, and the generator that fills in a
 * look and personality for agents the server has never seen before.
 */
import type { HairStyle, Look } from "@agent-office/protocol";
import { CLOTHES, HAIR, HAIR_STYLES, PANTS, SKIN, isHex, resolvePair, shade } from "../appearance/palette.ts";
import { ACTIVITIES, TRAITS, type Activity } from "../appearance/personality.ts";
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

export interface OfficeConfig {
  office: {
    name: string;
    /** IANA zone used for the clock and daylight; defaults to the server's. */
    timezone?: string;
    /** Walking speed in tiles per second. */
    speed: number;
    /** Cats appear at one per 25 agents (max 6). Set false to keep it cat-free. */
    cats: boolean;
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
  /** Keyed by "source:agentId". */
  agents: Record<string, AgentConfig>;
}

export const DEFAULT_CONFIG: OfficeConfig = {
  office: { name: "Agent Office", speed: 1.9, cats: true },
  server: { host: "127.0.0.1", port: 4300, stateFile: "office.state.json" },
  clients: {},
  connectors: { tokens: [], autoRegister: true, presenceTimeout: 90 },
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
    office: {
      name: str(office.name, DEFAULT_CONFIG.office.name),
      timezone: typeof office.timezone === "string" ? office.timezone : undefined,
      speed: num(office.speed, DEFAULT_CONFIG.office.speed, 0.1),
      cats: office.cats !== false,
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
    agents: {},
  };

  if (Array.isArray(clients.tokens)) warn("clients.tokens is no longer used; set clients.password instead");
  if (tls && !cfg.server.tls) warn("server.tls needs both cert and key paths; serving plain HTTP");

  if (cfg.office.timezone) {
    try {
      new Intl.DateTimeFormat("en", { timeZone: cfg.office.timezone });
    } catch {
      warn(`office.timezone "${cfg.office.timezone}" is not a known time zone; using the server's`);
      cfg.office.timezone = undefined;
    }
  }

  const agents = raw.agents == null ? {} : raw.agents;
  if (!isObj(agents)) throw new ConfigError("agents must be a mapping of \"source:id\" to agent settings");
  for (const [key, value] of Object.entries(agents)) {
    if (!isObj(value)) {
      warn(`agents.${key} is not a mapping; skipped`);
      continue;
    }
    cfg.agents[key] = normaliseAgent(key, value, warn);
  }
  return cfg;
}

function normaliseAgent(key: string, a: Record<string, unknown>, warn: (msg: string) => void): AgentConfig {
  const at = (field: string) => `agents.${key}.${field}`;
  const sep = key.indexOf(":");
  const source = typeof a.source === "string" ? a.source : sep > 0 ? key.slice(0, sep) : "manual";
  const out: AgentConfig = {
    name: typeof a.name === "string" && a.name.trim() ? a.name : sep > 0 ? key.slice(sep + 1) : key,
    source,
  };
  for (const f of ["role", "team", "reportsTo", "firstSeen"] as const) if (typeof a[f] === "string") out[f] = a[f] as string;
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

/**
 * A complete, deterministic look and personality for a key. Written into the
 * YAML when an agent first appears, so it stays the same even if this
 * generator changes later.
 */
export function generateAgent(key: string, details: { name?: string; role?: string; team?: string; source: string }): AgentConfig {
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
  const names = Object.keys(TRAITS);
  const first = pick(names);
  let second = pick(names);
  while (second === first) second = pick(names);
  const sep = key.indexOf(":");
  const agent: AgentConfig = {
    name: details.name || (sep > 0 ? key.slice(sep + 1) : key),
    source: details.source,
  };
  if (details.role) agent.role = details.role;
  if (details.team) agent.team = details.team;
  agent.traits = [first, second];
  agent.look = look;
  agent.firstSeen = new Date().toISOString();
  return agent;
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
