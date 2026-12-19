/**
 * Wire protocol shared by the server, the client and agent connectors.
 *
 *   connector ──HTTP POST /api/v1/events──▶ server ──WebSocket /ws──▶ client
 *
 * Connectors describe *what agents are doing*. The server owns everything
 * visual (looks, personalities, desks, wandering about) and streams the
 * resulting office to clients.
 */

export { conversationPercent } from "./personality.ts";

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
  /** The connector supplies a name that the office editor must leave alone. */
  nameLocked?: boolean;
  /** On first registration, disambiguate the suggested name against the roster. */
  uniqueName?: boolean;
  role?: string;
  /**
   * What kind of worker this is (coder, writer, analyst, tester, designer,
   * researcher, ops, lead, generalist, or one defined in office.yaml). Sets
   * their chatter and emotes. Taken from the role when not given.
   */
  persona?: string;
  team?: string;
  /** Another agent id from the same source. */
  reportsTo?: string;
  /** Meet with the reporting agent without reserving a desk. */
  meetingHelper?: boolean;
  url?: string;
  /**
   * A one-off agent, such as a CI runner that does a single job and is thrown
   * away: it isn't written to office.yaml, and its desk is freed when it leaves.
   */
  temporary?: boolean;
}

/** The agent's current state. Replaces the previous status entirely. */
export interface StatusEvent {
  type: "agent.status";
  agent: string;
  state: AgentState;
  /**
   * Agents (ids from the same source) this one is working with right now, e.g.
   * a subagent and the session that started it. Working together sends them
   * to a meeting room. Agents working on the same task meet anyway.
   */
  with?: string[];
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
  /**
   * Gone for good (deleted, terminated): free their desk. Without it they've
   * only stepped out (the connector stopped, say) and their desk waits for them.
   */
  gone?: boolean;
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
  | "bang" | "ask" | "tick" | "zzz" | "heart" | "dots" | "cup" | "book" | "note" | "pause" | "star"
  | "alert" | "drop"
  // Persona emotes.
  | "idea" | "code" | "gear" | "pen" | "chart" | "clipboard" | "bug" | "flask" | "palette" | "search";

/** Status as shown in the office (adds "leaving" to AgentState). */
export type PersonStatus = AgentState | "leaving";

export type Point = [number, number];

export type Gender = "male" | "female";

export const DESKS = {
  coder: "Developer", writer: "Writer", analyst: "Analyst", tester: "Tester",
  designer: "Designer", researcher: "Researcher", ops: "DevOps", lead: "Manager", generalist: "General",
};
export type DeskStyle = keyof typeof DESKS;
export const isDeskStyle = (v: unknown): v is DeskStyle => typeof v === "string" && Object.hasOwn(DESKS, v);

export interface EditAgent {
  t: "editAgent";
  id: string;
  name: string;
  deskStyle?: DeskStyle | "auto";
  gender?: Gender;
  look?: import("./appearance.ts").Appearance;
}

export interface AgentEditResult {
  t: "agentEditResult";
  id: string;
  error?: string;
}

export interface PersonView {
  eating?: boolean;
  nameLocked?: boolean;
  deskStyle?: DeskStyle | "auto";
  gender?: Gender;
  temporary?: boolean;
  id: string;
  /** Not an agent: the office manager, or a visitor passing through. */
  kind?: "manager" | "visitor" | "owner";
  defaultDesk?: DeskStyle;
  /** The persona's name, for the card ("Writer"). */
  persona?: string;
  /** Walking speed multiplier (rushing back to work is faster). Default 1. */
  pace?: number;
  /** Carrying a parcel. */
  carry?: boolean;
  /** The only cubicle this agent may open on approach. */
  stallDoor?: number;
  /** Closed cubicle, only during the private part of a bathroom break. */
  occupiedStall?: number;
  washing?: boolean;
  visitor?: "window" | "pizza" | "maintenance" | "guard" | "photographer" | "candidate" | "pest";
  effect?: "pose" | "slice" | "flash" | "serve";
  cleaning?: "vacuum" | "mop";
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
  /** Mutual idle chat scores, from -10 to +10. Missing peers are neutral. */
  relationships?: Record<string, number>;
  tie: { id: string; n: number } | null;
}

export interface CatView {
  id: string;
  /** Office pets are cats unless they say otherwise. */
  kind?: "cat" | "dog";
  x: number;
  y: number;
  path: Point[] | null;
  t0: number;
  dir: number;
  nap: boolean;
}

export type ItemKind =
  | "desk" | "coffee" | "board" | "door" | "lift" | "rack" | "plant"
  | "shelf" | "window" | "sofa" | "lamp" | "catbed"
  | "mtable" | "mchair" | "screen" | "glass"
  | "reception" | "cooler" | "xmastree" | "pumpkins"
  // Solid wall sections (dir and len, like glass); your office's red door, and
  // the server room's door. A door stands in a wall along x and opens towards
  // -y, or with dir 1 along y, opening towards -x.
  | "kitchendoor" | "dining" | "drinks" | "fridge" | "microwave" | "counter"
  | "wcdoor" | "stall" | "sink" | "wall" | "officedoor" | "serverdoor";

/**
 * A stretch of floor: the main room, or a room built on outside it (your
 * office, a meeting room, the server room).
 */
export interface AreaView {
  kind: "hall" | "study" | "meeting" | "server" | "bathroom" | "kitchen";
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Seasonal dressing, chosen by the server from the date in the office's time zone. */
export type Season = "christmas" | "halloween" | "valentine";

export interface LayoutItem {
  upgrade?: number;
  stall?: number;
  fullHeight?: boolean;
  rack?: number;
  k: ItemKind;
  x: number;
  y: number;
  /** For desks: who sits there. */
  agent?: string | null;
  /** Identity for a reserved desk while its agent is away. */
  deskOwner?: { name: string; role: string; source: string; level: number };
  /**
   * For meeting chairs: which way the sitter faces (0 = +x, 2 = −x).
   * For glass panels: 0 runs along x, 1 runs along y.
   */
  dir?: number;
  /** For glass panels: length in tiles (at most 1). */
  len?: number;
  /** For wall sections: cut away at knee height rather than head height (the server room's). */
  low?: boolean;
}

/** A glass-walled meeting room in the meeting wing, beside the main office. */
export interface RoomView {
  key: string;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Only remove the section if its roster still matches the one reviewed. */
export interface DeletePod {
  t: "deletePod";
  key: string;
  members: string[];
}

export interface PodView {
  members: string[];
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
  /** Absent from servers before meeting rooms. */
  rooms?: RoomView[];
  /** Seasonal decorations to draw, if any. */
  season?: Season;
  /** Your office, built on outside the main room's left wall. Absent from older servers. */
  study?: RoomView;
  /** The server room, by the lift. */
  servers?: RoomView;
  /**
   * The floor: the main room and the rooms built on round it. W and D are the
   * whole plan's size; anything outside these areas is outdoors. Older
   * servers send none: then the main room is all of W × D.
   */
  areas?: AreaView[];
  /** The tall outer walls, at the back and left of the plan: segments [x0, y0, x1, y1], each along x or y. */
  walls?: Array<[number, number, number, number]>;
  /** Your office door, where agents queue for your decisions. */
  door: Point;
}

export type FeedType = "hired" | "left" | "finished" | "failed" | "done" | "handoff" | "started" | "waiting" | "blocked" | "level" | "meeting" | "visitor";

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

/** Absolute task.done count for one agent and office hour (Unix seconds). */
export interface WorkCount {
  hour: number;
  id: string;
  name: string;
  colour: string;
  count: number;
}

export const workKey = (row: Pick<WorkCount, "hour" | "id">) => row.hour + "/" + row.id;
export const WORK_RETENTION = 15 * 86400; // 14 local days plus daylight saving margin

export function workHour(now: number, timezone: string): number {
  const minute = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, minute: "numeric" });
  return (Math.floor(now / 60) - Number(minute.format(now * 1000))) * 60;
}

/** Board columns (to do, doing, done): agent ids, one sticky note each. */
export type Board = [Array<string | null>, Array<string | null>, Array<string | null>];

export interface MonitorView {
  id: string;
  name: string;
  slot: number;
  state: "up" | "down" | "repairing";
  at: number;
}

export * from "./office-design.ts";
import type { Environment } from "./office-design.ts";
export interface InitMessage {
  environment?: Environment;
  monitors?: MonitorView[];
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
  work?: WorkCount[];
  board: Board;
  sources: SourceView[];
}

export interface PatchMessage {
  environment?: Environment;
  /** One-shot results, including chats at the relationship score limits. */
  conversations?: Array<{ participants: [string, string]; delta: 1 | -1 }>;
  monitors?: MonitorView[];
  t: "patch";
  now: number;
  layout?: LayoutView;
  people?: PersonView[];
  cats?: CatView[];
  gone?: string[];
  feed?: FeedItem[];
  totals?: Totals;
  work?: WorkCount[];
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

export type ServerMessage = InitMessage | PatchMessage | SourcesMessage | AgentEditResult;
