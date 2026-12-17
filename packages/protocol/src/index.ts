/**
 * Wire protocol shared by the server, the client and agent connectors.
 *
 *   connector ──HTTP POST /api/v1/events──▶ server ──WebSocket /ws──▶ client
 *
 * Connectors describe *what agents are doing*. The server owns everything
 * visual (looks, personalities, desks, wandering about) and streams the
 * resulting office to clients.
 */

/**
 * Bumped on breaking wire changes. Apps refuse to talk across a mismatch
 * instead of misbehaving, since server, client and connectors are deployed
 * separately.
 */
export const PROTOCOL_VERSION = 1;

/** Release version shared by all the apps in this repo. */
export const APP_VERSION = "0.2.0";

// ─── Progression ─────────────────────────────────────────────────────────────
// Shared so the server's announcements and the client's drawing agree.

/** XP awarded by the server. */
export const XP = {
  /** A task reported done (once per task). */
  task: 20,
  /** A run that ends without failing. */
  run: 5,
  /** Each minute spent working. */
  minute: 1,
  /** Handing a task over to someone else. */
  handoff: 3,
} as const;

/** Level 1 at 0 XP, 2 at 25, 3 at 100, 4 at 225… (25 × (level − 1)²). */
export const levelFor = (xp: number): number => 1 + Math.floor(Math.sqrt(Math.max(0, xp) / 25));
export const xpForLevel = (level: number): number => 25 * (Math.max(1, level) - 1) ** 2;

export type PerkId = "mug" | "lamp" | "plant" | "screen2" | "chair" | "walnut" | "keyboard" | "trophy" | "gold";

/** Desk upgrades, earned at these levels and kept for good. */
export const PERKS: ReadonlyArray<{ level: number; id: PerkId; name: string }> = [
  { level: 2, id: "mug", name: "a coffee mug" },
  { level: 3, id: "lamp", name: "a desk lamp" },
  { level: 4, id: "plant", name: "a desk plant" },
  { level: 5, id: "screen2", name: "a second monitor" },
  { level: 6, id: "chair", name: "a comfy chair" },
  { level: 7, id: "walnut", name: "a walnut desk" },
  { level: 8, id: "keyboard", name: "a glowing keyboard" },
  { level: 10, id: "trophy", name: "a trophy" },
  { level: 12, id: "gold", name: "a gold-trimmed desk" },
];

export const hasPerk = (level: number, id: PerkId): boolean => PERKS.some((p) => p.id === id && level >= p.level);
export const nextPerk = (level: number) => PERKS.find((p) => p.level > level) ?? null;

/**
 * WebSocket close codes. The server sends loggedOut; the client relay sends
 * refused and unreachable to tell the page why.
 */
export const CLOSE_CODES = { refused: 4001, unreachable: 4002, loggedOut: 4401 } as const;

/** `GET /api/v1/info` */
export interface ServerInfo {
  app: "agent-office-server";
  version: string;
  protocol: number;
  name: string;
  /** Clients must log in with the office password. */
  passwordRequired: boolean;
}

/** `POST /api/v1/login` body. 200 = right, 401 = wrong, 429 = too many tries. */
export interface LoginRequest {
  password: string;
}

// ─── Connector → server ──────────────────────────────────────────────────────

/** What an agent is doing right now. */
export type AgentState =
  | "idle" // nothing to do: wanders the office
  | "working" // busy on a task
  | "waiting" // needs a human decision (queues at the door)
  | "blocked" // stuck (goes to ask their lead)
  | "failed" // last run crashed
  | "paused"; // switched off for now (naps at desk)

export const AGENT_STATES: readonly AgentState[] = ["idle", "working", "waiting", "blocked", "failed", "paused"];

export interface TaskRef {
  id: string;
  title: string;
  /** Optional link the client shows as "Open task". */
  url?: string;
}

export interface AskRef {
  id: string;
  title: string;
  detail?: string;
  url?: string;
}

/** Introduce an agent (or refresh its details). Safe to send repeatedly. */
export interface HelloEvent {
  type: "agent.hello";
  agent: string;
  name?: string;
  role?: string;
  team?: string;
  /** Another agent id from the same source. */
  reportsTo?: string;
  url?: string;
}

/** The agent's current state. Replaces the previous status entirely. */
export interface StatusEvent {
  type: "agent.status";
  agent: string;
  state: AgentState;
  task?: TaskRef;
  /** Tool currently in use, e.g. "Bash". */
  tool?: string;
  /** Short free text: what the agent is up to. */
  activity?: string;
  /** Required for state "waiting". */
  ask?: AskRef;
  /** For state "failed". */
  error?: string;
  /** Spend this month, in cents. */
  spent?: number;
  budget?: number;
}

/** A line of output worth showing as a speech bubble. */
export interface SayEvent {
  type: "agent.say";
  agent: string;
  text: string;
}

/** A task was finished. Earns XP and confetti. */
export interface TaskDoneEvent {
  type: "task.done";
  agent: string;
  task: TaskRef;
}

/** One agent passes a task to another. */
export interface HandoffEvent {
  type: "task.handoff";
  agent: string;
  to: string;
  task: TaskRef;
}

/** The agent left: walks to the lift. Its look is kept for next time. */
export interface ByeEvent {
  type: "agent.bye";
  agent: string;
}

export type ConnectorEvent = HelloEvent | StatusEvent | SayEvent | TaskDoneEvent | HandoffEvent | ByeEvent;

/** Body of `POST /api/v1/events`. */
export interface EventBatch {
  /** PROTOCOL_VERSION the connector was built against. */
  protocol?: number;
  /** Stable connector name, e.g. "claude-code@build-box". Agent ids are scoped to it. */
  source: string;
  events: ConnectorEvent[];
  /**
   * Optional full roster for this source. Agents of this source that are not
   * listed leave the office. Send it with heartbeats to keep agents present.
   */
  present?: string[];
}

export interface EventBatchResult {
  ok: boolean;
  accepted: number;
  errors?: string[];
}

// ─── Server → client ─────────────────────────────────────────────────────────

/** Fully resolved colours: the client never deals with palette names. */
export interface Look {
  skin: string;
  skin2: string;
  hair: string;
  hair2: string;
  shirt: string;
  shirt2: string;
  pants: string;
  hat: string;
  style: HairStyle;
  glasses: boolean;
  beard: boolean;
}

export type HairStyle = "bun" | "beanie" | "fluff" | "bob" | "short" | "long" | "cap" | "mohawk" | "bald";

export type Pose = "stand" | "walk" | "sit" | "type" | "sofa" | "nap";

export type Icon =
  | "bang" | "ask" | "tick" | "zzz" | "heart" | "dots" | "cup" | "book" | "note" | "pause" | "star";

/** Status as shown in the office (adds "leaving" to AgentState). */
export type PersonStatus = AgentState | "leaving";

export type Point = [number, number];

export interface PersonView {
  id: string;
  name: string;
  source: string;
  role: string;
  team: string;
  look: Look;
  traits: string[];
  x: number;
  y: number;
  /** When walking: waypoints, started at server time t0. */
  path: Point[] | null;
  t0: number;
  dir: number;
  pose: Pose;
  icon: Icon | null;
  mug: boolean;
  seat: Point | null;
  st: PersonStatus;
  act: string;
  tool: string | null;
  task: TaskRef | null;
  ask: AskRef | null;
  error: string | null;
  say: string | null;
  sayT: number;
  level: number;
  xp: number;
  done: number;
  ok: number;
  bad: number;
  spent: number;
  budget: number;
  since: number;
  url: string | null;
  tie: { id: string; n: number } | null;
}

export interface CatView {
  id: string;
  x: number;
  y: number;
  path: Point[] | null;
  t0: number;
  dir: number;
  nap: boolean;
}

export type ItemKind =
  | "desk" | "coffee" | "board" | "door" | "lift" | "rack" | "plant"
  | "shelf" | "window" | "sofa" | "lamp" | "catbed";

export interface LayoutItem {
  k: ItemKind;
  x: number;
  y: number;
  /** For desks: who sits there. */
  agent?: string | null;
}

export interface PodView {
  key: string;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LayoutView {
  W: number;
  D: number;
  items: LayoutItem[];
  pods: PodView[];
  door: Point;
}

export type FeedType = "hired" | "left" | "finished" | "failed" | "done" | "handoff" | "started" | "waiting" | "blocked" | "level";

export interface FeedItem {
  id: number;
  at: number;
  type: FeedType;
  who?: string;
  text: string;
  big?: boolean;
}

export interface Totals {
  runs: number;
  failed: number;
  done: number;
}

/** Board columns (to do, doing, done): agent ids, one sticky note each. */
export type Board = [Array<string | null>, Array<string | null>, Array<string | null>];

export interface InitMessage {
  t: "init";
  protocol: number;
  now: number;
  speed: number;
  tz: string;
  company: { name: string };
  layout: LayoutView;
  totals: Totals;
  people: PersonView[];
  cats: CatView[];
  feed: FeedItem[];
  board: Board;
  sources: SourceView[];
}

export interface PatchMessage {
  t: "patch";
  now: number;
  layout?: LayoutView;
  people?: PersonView[];
  cats?: CatView[];
  gone?: string[];
  feed?: FeedItem[];
  totals?: Totals;
  board?: Board;
  company?: { name: string };
}

export interface SourceView {
  name: string;
  lastSeen: number;
  agents: number;
  online: boolean;
}

export interface SourcesMessage {
  t: "sources";
  sources: SourceView[];
}

export type ServerMessage = InitMessage | PatchMessage | SourcesMessage;
