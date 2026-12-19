/**
 * The live office: who is here, where they sit, where they are walking and
 * what they are doing. Connector events change agents' status; idle agents
 * wander according to their personality. Every change is collected and
 * flushed to listeners as a patch.
 */
import type {
  AgentState,
  AskRef,
  Board,
  WorkCount,
  CatView,
  FeedItem,
  FeedType,
  Icon,
  InitMessage,
  MonitorView,
  Look,
  PatchMessage,
  PersonStatus,
  PersonView,
  Point,
  Pose,
  Season,
  StatusEvent,
  TaskRef,
  Totals,
} from "@agent-office/protocol";
import { conversationPercent, levelFor, workHour, workKey, WORK_RETENTION, PERKS, PROTOCOL_VERSION, XP } from "@agent-office/protocol";
import type { Activity } from "../appearance/personality.ts";
import type { Persona } from "../appearance/personas.ts";
import { simulated, currentSky, location } from "./weather.ts";
import { installed, standard, validDesign, UPGRADES, type Design, type Environment, isDeskStyle } from "@agent-office/protocol";
import { buildLayout, layoutView, OWNER_ID, POD_SIZE, roomsFor, type Desk, type Layout, type Place, type PodInput, type Room } from "./layout.ts";
import { seasonFor } from "./season.ts";
import { makeRouter, type Router } from "./router.ts";

const FOREVER = Infinity;
const FEED_LIMIT = 300;
const MAX_TASKS = 200;


const clip = (value: unknown, max: number): string => {
  const s = String(value ?? "").replace(/\s+/g, " ").trim();
  return s.length > max ? s.slice(0, max - 1).trimEnd() + "…" : s;
};

/** Everything the office needs to know to dress and seat an agent. */
export interface Profile {
  nameLocked?: boolean;
  deskStyle?: PersonView["deskStyle"];
  gender?: PersonView["gender"];
  temporary?: boolean;
  name: string;
  source: string;
  role: string;
  team: string;
  lead: boolean;
  boss: string | null;
  meetingHost?: string;
  look: Look;
  traits: string[];
  likes: Record<Activity, number>;
  /** Personality lines, which join the persona's chat. */
  lines: string[];
  url: string | null;
  /** What kind of worker: sets what they say and their emotes. */
  persona: Persona;
}

/** Long-lived record kept between visits and restarts. */
export interface Record_ {
  lastMeal?: string;
  xp: number;
  done: number;
  ok: number;
  bad: number;
  ties: Record<string, number>;
  relationships?: Record<string, number>;
  since: number;
}

export interface SavedState {
  design?: Design;
  officeXP?: number;
  stalls?: number;
  monitors?: MonitorView[];
  version: 1;
  records: Record<string, Record_>;
  pods: Record<string, { order: number; slots: Array<string | null> }>;
  feed: FeedItem[];
  work?: WorkCount[];
  totals: Totals;
}

interface Conversation { first?: string }

type Cleaning = NonNullable<PersonView["cleaning"]>;
type Visitor = NonNullable<PersonView["visitor"]>;
type Visit = "delivery" | "guest" | "parcel" | Cleaning | Visitor;

const VISITORS: Record<Visitor, [string, string, string, string, Look["style"]]> = {
  window: ["Window cleaner", "Washing the windows", "#3399c7", "#235981", "beanie"],
  pizza: ["Pizza courier", "Delivering pizza", "#df4336", "#962636", "cap"],
  maintenance: ["Maintenance worker", "Servicing the coffee machine", "#ee9b32", "#a46032", "cap"],
  guard: ["Security guard", "Night patrol", "#365889", "#22304f", "cap"],
  photographer: ["Photographer", "Taking photos", "#765197", "#483861", "bob"],
  candidate: ["Interview candidate", "Interviewing", "#4b7483", "#293e5d", "short"],
  pest: ["Pest controller", "Chasing a mouse", "#91ad50", "#586836", "cap"],
};

type Step =
  | { gather: "pizza" | "photographer" }
  | { wash: true }
  | { repaired: string }
  | { go: Point; raw?: boolean; mug?: boolean; carry?: boolean; rush?: boolean }
  | {
      effect?: PersonView["effect"];
      eating?: string;
      occupied?: boolean; washing?: boolean;
      wait: number; pose?: Pose; dir?: number; icon?: Icon; talk?: boolean; conversation?: Conversation;
      /** Say exactly this (instead of a random line). */
      say?: string;
      carry?: boolean;
      /** The newcomer's check-in at reception: done once this starts. */
      checkIn?: boolean;
      /** Hand what they're carrying to this person, who holds it for a moment. */
      give?: string;
    }
  | { end: true };

export type PetKind = "cat" | "dog" | "both" | "none";

/** How long newcomers stop at reception, in seconds. */
const CHECK_IN = 2;
/** How much faster someone walks when they rush back to work. */
const RUSH = 2.2;

interface Person extends Profile, Record_ {
  conversation?: Conversation;
  id: string;
  /** Agents come from connectors; the manager and visitors are the office's own. */
  kind: "agent" | "manager" | "visitor" | "owner";
  /** Walking speed multiplier for the current walk. */
  pace: number;
  carry: boolean;
  visitor?: Visitor;
  effect?: PersonView["effect"];
  interviewRoom?: string;
  gathering?: boolean;
  cleaning?: Cleaning;
  nextSnack?: number;
  diningSeat?: number;
  pickup?: number;
  eating?: boolean;
  stall?: number;
  sink?: number;
  occupied?: boolean;
  washing?: boolean;
  /** Just arrived: stop at reception before anything else. */
  checkIn: boolean;
  /** Until when walks are a rush (a task started while they were away from their desk). */
  rushUntil: number;
  /** When they next emote or mutter something while working. */
  nextEmote: number;
  /** When they put down something they were handed. */
  dropAt: number;
  // Where they are and what they are doing with their body.
  x: number | null;
  y: number | null;
  path: Point[] | null;
  t0: number;
  dir: number;
  pose: Pose;
  icon: Icon | null;
  mug: boolean;
  q: Step[];
  until: number;
  spot: Point | null;
  desk: Desk | null;
  // What the connector says.
  st: PersonStatus;
  act: string;
  task: TaskRef | null;
  tool: string | null;
  ask: AskRef | null;
  error: string | null;
  spent: number;
  budget: number;
  activity: string | null;
  // Speech and flourishes.
  say: string | null;
  sayT: number;
  spoke: number;
  flash: { icon: Icon; until: number } | null;
  recentlyDone: Set<string>;
  /** Seconds worked towards the next minute's XP. */
  workSec: number;
  /** Who the connector says they're working with. */
  with: string[];
  /** The meeting room they're in, and where in it. */
  meeting: string | null;
  place: Place | null;
}

/** A meeting: who's in it, and where. */
interface Meeting {
  room: Room;
  members: string[];
}

/** How long a hand-off meeting lasts, in seconds. */
const HANDOFF_MEETING = 25;

interface Cat {
  id: string;
  kind: "cat" | "dog";
  x: number;
  y: number;
  path: Point[] | null;
  t0: number;
  dir: number;
  nap: boolean;
  until: number;
}

interface TaskInfo {
  title: string;
  column: 0 | 1 | 2;
  agent: string | null;
}

export interface OfficeOptions {
  name: string;
  timezone: string;
  speed: number;
  /** Default: cat. */
  pet?: PetKind;
  /** Average minutes between visitors; 0 (the default) for none. */
  visitors?: number;
  /** Follow the calendar (true), never (false, the default) or force a season. */
  seasonal?: boolean | Season;
  /** Who runs reception, if anyone. */
  manager?: Profile | null;
  /** You, at your desk in the corner office. */
  owner?: Profile | null;
  saved?: SavedState | null;
  random?: () => number;
}

export interface OfficeSettings {
  name: string;
  timezone: string;
  speed: number;
  pet: PetKind;
  visitors: number;
  seasonal: boolean | Season;
  manager: Profile | null;
  owner: Profile | null;
}

const MANAGER_ID = "office:manager";

const GUESTS = [
  "Hi! I’m here to see {name}.", "Morning! Meeting with {name}?", "I’ve got an interview with {name}.",
  "Is {name} in? I’ll wait.", "Delivering the quarterly numbers for {name}.",
];
const GREETINGS = ["Welcome! Sign in here.", "Lovely, I’ll let them know.", "Take a seat, they won’t be long.", "Morning! Coffee’s that way."];
const CHECK_INS = ["Morning, {name}!", "Desk’s that way, {name}.", "Welcome, {name}.", "Badge, {name}? Lovely.", "Hi {name}! Grab a coffee."];
const FOR_YOU = ["Parcel for you!", "This just came for you.", "Special delivery!", "One for you, boss."];
const COURIER = ["Parcel for the office!", "Sign here, please.", "Delivery!"];

export class Office {
  name: string;
  timezone: string;
  speed: number;
  pet: PetKind;
  visitors: number;
  seasonal: boolean | Season;
  now = Date.now() / 1000;

  private readonly random: () => number;
  private readonly people = new Map<string, Person>();
  private readonly records: Record<string, Record_>;
  private stallCount: number;
  private pods: SavedState["pods"];
  private feed: FeedItem[];
  private feedId: number;
  private totals: Totals;
  private work = new Map<string, WorkCount>();
  private changedWork = new Map<string, WorkCount>();
  private lastWorkHour?: number;
  private tasks = new Map<string, TaskInfo>();
  private cats: Cat[] = [];
  private layout!: Layout;
  private route!: Router;
  private shape = "";
  private started = false;
  private approvalLine = "";
  private meetings = new Map<string, Meeting>();
  /** The manager and visitors: people who aren't agents. */
  private readonly extras = new Map<string, Person>();
  private managerProfile: Profile | null;
  private ownerProfile: Profile | null;
  readonly monitors: MonitorView[];
  private monitorsChanged = false;
  private repairing: string | null = null;
  private nextVisit = 0;
  private nextCameo = 0;
  private seenVisitors = new Set<Visitor>();
  private nextCleaning = 0;
  private cleaner: Cleaning = "vacuum";
  private visitSeq = 0;
  private season: Season | null = null;
  private lastSeasonCheck = 0;
  /** Short meetings after a hand-off: [from, to, until]. */
  private handoffs: Array<[string, string, number]> = [];
  private lastRegroup = 0;
  /** When each group last met, so a meeting that pauses and resumes isn't announced twice. */
  private announced = new Map<string, number>();

  // Pending patch.
  private dirty = new Set<Person | Cat>();
  private conversations: NonNullable<PatchMessage["conversations"]> = [];
  private gone: string[] = [];
  private news: FeedItem[] = [];
  private environment: Environment;
  private environmentChanged = false;
  private weatherCheck = 0;
  private liveSky?: Environment["sky"];
  private readonly coordinates = location();
  private layoutChanged = false;
  private boardChanged = false;
  private companyChanged = false;
  private listeners = new Set<(patch: PatchMessage) => void>();

  constructor(options: OfficeOptions) {
    this.name = options.name;
    this.timezone = options.timezone;
    this.speed = options.speed;
    this.pet = options.pet ?? "cat";
    this.visitors = options.visitors ?? 0;
    this.seasonal = options.seasonal ?? false;
    this.managerProfile = options.manager ?? null;
    this.ownerProfile = options.owner ?? null;
    this.random = options.random ?? Math.random;
    this.season = this.seasonNow();
    const saved = options.saved;
    this.monitors = saved?.monitors ?? [];
    this.records = saved?.records ?? {};
    this.environment = {
      xp: saved?.officeXP ?? Object.values(this.records).reduce((sum,r) => sum + r.xp, 0),
      design: saved?.design && validDesign(saved.design) ? saved.design : standard,
      sky: "Clear", liveAvailable: !!this.coordinates, liveOffline: false,
    };
    this.updateSky();
    this.stallCount = saved?.stalls ?? 0;
    this.pods = saved?.pods ?? {};
    this.feed = saved?.feed ?? [];
    this.feedId = this.feed[0]?.id ?? 0;
    for (const row of saved?.work ?? []) this.work.set(workKey(row), row);
    this.totals = saved?.totals ?? { runs: 0, failed: 0, done: 0 };
    this.rebuild();
    this.hireManager();
    this.seatOwner();
  }

  // ─── Public API ────────────────────────────────────────────────────────────

  has(id: string): boolean {
    const p = this.people.get(id);
    return !!p && p.st !== "leaving";
  }

  ids(): string[] {
    return [...this.people.keys()];
  }

  setOffice(options: OfficeSettings): void {
    if (options.name !== this.name) this.companyChanged = true;
    this.name = options.name;
    this.timezone = options.timezone;
    this.speed = options.speed;
    if (options.visitors !== this.visitors) this.nextVisit = this.nextCleaning = this.nextCameo = 0;
    this.visitors = options.visitors;
    const reseason = options.seasonal !== this.seasonal;
    this.seasonal = options.seasonal;
    if (reseason) this.season = this.seasonNow();
    if (options.pet !== this.pet || reseason) {
      this.pet = options.pet;
      this.rebuild();
    }
    if (JSON.stringify(options.manager) !== JSON.stringify(this.managerProfile)) {
      this.managerProfile = options.manager;
      this.hireManager();
    }
    if (JSON.stringify(options.owner) !== JSON.stringify(this.ownerProfile)) {
      this.ownerProfile = options.owner;
      this.seatOwner();
    }
  }

  /** Bring a visitor in now, for demos and tests. A "parcel" is a delivery for you. */
  visit(kind: Visit): void {
    this.spawnVisitor(kind);
  }

  updateProfile(id: string, profile: Profile): void {
    this.admit(id, profile);
    const desk = this.layout.items.find(item => item.agent === id && item.k === "desk");
    if (desk?.deskOwner && desk.deskOwner.name !== profile.name) {
      desk.deskOwner.name = profile.name;
      this.layoutChanged = true;
    }
    this.flush();
  }

  /** Bring an agent into the office, or update how it looks and where it sits. */
  admit(id: string, profile: Profile): void {
    let p = this.people.get(id);
    let reseat = false;
    if (!p) {
      const rec = this.records[id];
      p = {
        id,
        ...profile,
        lastMeal: rec?.lastMeal,
        xp: rec?.xp ?? 0,
        done: rec?.done ?? 0,
        ok: rec?.ok ?? 0,
        bad: rec?.bad ?? 0,
        ties: rec?.ties ?? {},
        relationships: rec?.relationships ?? {},
        since: rec?.since ?? this.now,
        x: null, y: null, path: null, t0: 0, dir: 0, pose: "stand", icon: null, mug: false,
        q: [], until: 0, spot: null, desk: null,
        st: "idle", act: "", task: null, tool: null, ask: null, error: null, spent: 0, budget: 0, activity: null,
        say: null, sayT: 0, spoke: 0, flash: null, recentlyDone: new Set(), workSec: 0,
        with: [], meeting: null, place: null,
        // Newcomers check in at reception; a crowd arriving at once (a connector's
        // whole roster) mostly doesn't, so three at a time do and the rest go straight in.
        kind: "agent", pace: 1, carry: false, rushUntil: 0, nextEmote: 0, dropAt: 0,
        checkIn: !profile.meetingHost && this.started && [...this.people.values()].filter((o) => o.checkIn).length < 3,
      };
      this.people.set(id, p);
      if (this.started) this.post("hired", p, rec ? `${p.name} is back` : `${p.name} joined`);
      reseat = true;
    } else {
      if (p.st === "leaving") {
        p.st = "idle";
        reseat = true;
      }
      if (p.team !== profile.team || p.lead !== profile.lead || p.meetingHost !== profile.meetingHost) reseat = true;
      if (JSON.stringify([p.deskStyle, p.persona.id, p.name, p.nameLocked, p.gender, p.look, p.traits, p.role, p.url, p.boss]) !==
          JSON.stringify([profile.deskStyle, profile.persona.id, profile.name, profile.nameLocked, profile.gender, profile.look, profile.traits, profile.role, profile.url, profile.boss])) {
        this.dirty.add(p);
      }
      Object.assign(p, profile);
    }
    if (reseat) this.rebuild();
  }

  /**
   * The agent leaves: walks to the lift and disappears. Their desk waits for
   * them unless they've gone for good (`release`).
   */
  dismiss(id: string, release = false): void {
    if (release) this.releaseDesk(id);
    const p = this.people.get(id);
    if (!p || p.st === "leaving") {
      if (release) this.rebuild();
      return;
    }
    p.st = "leaving";
    p.desk = null;
    this.post("left", p, `${p.name} left`);
    this.rebuild();
    this.regroup();
    this.behave(p);
  }

  status(id: string, ev: Omit<StatusEvent, "type" | "agent">): void {
    const p = this.people.get(id);
    if (!p || p.st === "leaving") return;
    const prev = p.st;
    const prevTask = p.task;
    const next: AgentState = ev.state;
    const task = ev.task ? { id: String(ev.task.id), title: clip(ev.task.title, 90), ...(ev.task.url ? { url: ev.task.url } : {}) } : null;
    const ask = next === "waiting" && ev.ask
      ? { id: String(ev.ask.id), title: clip(ev.ask.title, 140), detail: clip(ev.ask.detail, 400), ...(ev.ask.url ? { url: ev.ask.url } : {}) }
      : null;
    const tool = next === "working" ? clip(ev.tool, 40) || null : null;
    const error = next === "failed" ? clip(ev.error, 200) || "Something went wrong" : null;
    if (JSON.stringify([p.task, p.tool, p.ask, p.error]) !== JSON.stringify([task, tool, ask, error])) this.dirty.add(p);
    p.task = task;
    p.tool = tool;
    p.ask = ask;
    p.error = error;
    p.activity = ev.activity ? clip(ev.activity, 90) : null;
    p.with = Array.isArray(ev.with) ? ev.with.filter((w) => typeof w === "string" && w !== id) : [];
    if (typeof ev.spent === "number") p.spent = ev.spent;
    if (typeof ev.budget === "number") p.budget = ev.budget;
    if (task) this.trackTask(task, next === "working" || next === "blocked" || next === "waiting" ? 1 : null, id);

    if (prev !== next) {
      // Leaving "working" for idle closes a run, and for failed fails it. Waiting
      // or blocked is a pause in the same run (it needs you), not the end of it.
      if (prev === "working" && next !== "waiting" && next !== "blocked") {
        if (next === "failed") {
          p.bad++;
          this.totals.runs++;
          this.totals.failed++;
        } else {
          p.ok++;
          this.totals.runs++;
          this.gain(p, XP.run);
          p.flash = { icon: "tick", until: this.now + 2.5 };
          // task.done already announced it; don't say it twice.
          if (!prevTask || !p.recentlyDone.has(prevTask.id)) {
            this.post("finished", p, `${p.name} wrapped up ${prevTask ? `“${clip(prevTask.title, 60)}”` : "a run"}`);
          }
        }
      } else if (next === "failed") {
        p.bad++;
      }
      // Picked up work while away from their desk: "!" and hurry back.
      if (prev === "idle" && next === "working" && p.desk && p.x != null && !p.checkIn) {
        const [x, y] = this.where(p);
        if (Math.hypot(x - p.desk.seat[0], y - p.desk.seat[1]) > 1.2) p.rushUntil = this.now + 15;
      }
      p.st = next;
      const title = task ? `“${clip(task.title, 60)}”` : "";
      const resumed = (prev === "waiting" || prev === "blocked") && (!task || task.id === prevTask?.id);
      if (next === "working" && !resumed) this.post("started", p, `${p.name} started ${title || "a run"}`);
      if (next === "waiting") this.post("waiting", p, `${p.name} is at your door`);
      if (next === "failed") this.post("failed", p, `${p.name}’s run failed${title ? ` on ${title}` : ""}`);
      if (next === "blocked") {
        this.post("blocked", p, `${p.name} is stuck${title ? ` on ${title}` : ""}`);
        if (p.boss && this.people.has(p.boss)) p.ties[p.boss] = (p.ties[p.boss] || 0) + 1;
      }
      this.behave(p);
    } else {
      const act = this.activityText(p);
      if (act !== p.act) {
        p.act = act;
        this.dirty.add(p);
      }
    }
    this.reshuffleApprovals();
    this.regroup();
  }

  say(id: string, text: string): void {
    const p = this.people.get(id);
    if (!p || p.st === "leaving" || this.now - p.spoke < 4) return;
    this.speak(p, clip(text, 90), 6);
  }

  taskDone(id: string, task: TaskRef): void {
    const p = this.people.get(id);
    this.totals.done++;
    const hour = workHour(this.now, this.timezone);
    if (hour !== this.lastWorkHour) {
      for (const [key, row] of this.work) {
        if (row.hour < hour - WORK_RETENTION) this.work.delete(key);
      }
      this.lastWorkHour = hour;
    }
    const key = workKey({ hour, id });
    const row = { hour, id, name: p?.name ?? id, colour: p?.look.shirt ?? "#39696b",
      count: (this.work.get(key)?.count ?? 0) + 1 };
    this.work.set(key, row);
    this.changedWork.set(key, row);
    this.trackTask({ id: String(task.id), title: clip(task.title, 90) }, 2, id);
    if (p) {
      const again = p.recentlyDone.has(String(task.id));
      p.done++;
      p.recentlyDone.add(String(task.id));
      if (p.recentlyDone.size > 20) p.recentlyDone.delete(p.recentlyDone.values().next().value!);
      if (!again) this.gain(p, XP.task); // a connector repeating itself earns nothing
      p.flash = { icon: "star", until: this.now + 3 };
      if (!again && this.random() < 0.5 && this.now - p.spoke > 3) this.speak(p, this.line(p, "done"));
      this.dirty.add(p);
    }
    this.post("done", p ?? null, `${p ? p.name + " finished" : "Finished"} “${clip(task.title, 60)}”`, true);
  }

  handoff(fromId: string, toId: string, task: TaskRef): void {
    const from = this.people.get(fromId);
    const to = this.people.get(toId);
    this.trackTask({ id: String(task.id), title: clip(task.title, 90) }, 0, toId);
    if (!from || !to) return;
    // The hand-off is the announcement; don't also say "wrapped up" when they stop working on it.
    from.recentlyDone.add(String(task.id));
    if (from.recentlyDone.size > 20) from.recentlyDone.delete(from.recentlyDone.values().next().value!);
    from.ties[to.id] = (from.ties[to.id] || 0) + 1;
    this.gain(from, XP.handoff);
    to.ties[from.id] = (to.ties[from.id] || 0) + 1;
    this.post("handoff", from, `${from.name} handed “${clip(task.title, 50)}” to ${to.name}`);
    // Talk it over in a meeting room, if there's one free; otherwise drop by their desk.
    this.handoffs.push([from.id, to.id, this.now + HANDOFF_MEETING]);
    this.regroup();
    if (!from.meeting && from.st === "idle" && to.desk) {
      this.queue(from, `Handing over to ${to.name}`, [{ go: to.desk.side }, { wait: 4, dir: 3, icon: "note" }]);
    }
  }

  on(listener: (patch: PatchMessage) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  heartbeat(id: string, name: string, up: boolean, at: number): boolean {
    let site = this.monitors.find(m => m.id === id);
    if (site && at <= site.at) return true;
    const previous = site?.state;
    if (!site) {
      if (this.monitors.length >= this.layout.servers.spots.length) return false;
      site = { id, slot: this.monitors.length, name, at, state: "up" };
      this.monitors.push(site);
    }
    site.at = at;
    site.name = name;
    site.state = up ? (previous && previous !== "up" ? "repairing" : "up") : "down";
    this.monitorsChanged = true;
    const ops = this.people.get("@ops");
    if (ops && !up && previous !== "down") {
      ops.flash = { icon: "alert", until: this.now + 5 };
      this.speak(ops, name + " is down!", 5);
    }
    if (ops && (!this.repairing || (this.repairing === id && !up)) && previous !== site.state) this.behave(ops);
    return true;
  }

  editOffice(d: Design): void {
    if (!validDesign(d) || (d.weather === "Live" && !this.coordinates)) return;
    const { weather, walls, floor, rugs, hidden, order } = d;
    this.environment.design = { weather, walls, floor, rugs, order: order?.slice(), hidden: [...hidden] };
    this.environmentChanged = true;
    this.updateSky();
  }

  private updateSky(): void {
    const env = this.environment;
    const mode = env.design.weather;
    const set = (sky: Environment["sky"], offline = false) => {
      if (env.design.weather !== mode || (env.sky === sky && env.liveOffline === offline)) return;
      env.sky = sky;
      env.liveOffline = offline;
      this.environmentChanged = true;
    };
    if (mode === "Live" && this.coordinates) {
      const show = () => set(this.liveSky ?? simulated(this.now, this.timezone), !this.liveSky);
      if (this.now < this.weatherCheck) return show();
      this.weatherCheck = this.now + 900;
      void currentSky(this.coordinates).catch(() => undefined).then(sky => {
        this.liveSky = sky;
        show();
      });
    } else if (mode === "Simulated" || mode === "Live") set(simulated(this.now, this.timezone), mode === "Live");
    else set(mode);
  }

  init(sources: InitMessage["sources"] = []): InitMessage {
    return {
      t: "init",
      environment: structuredClone(this.environment),
      protocol: PROTOCOL_VERSION,
      now: this.now,
      speed: this.speed,
      tz: this.timezone,
      company: { name: this.name },
      layout: layoutView(this.layout),
      totals: this.totals,
      work: [...this.work.values()],
      people: [...this.people.values(), ...this.extras.values()].map((p) => this.view(p)),
      cats: this.cats.map((c) => this.catView(c)),
      feed: this.feed.slice(0, 80),
      board: this.boardView(),
      sources,
      monitors: this.monitors,
    };
  }

  /** Advance time: finish walks, start the next thing, move cats, then flush. */
  tick(now: number): void {
    const dt = this.started ? Math.min(Math.max(0, now - this.now), 5) : 0; // cap: a stalled process shouldn't pay out
    this.now = now;
    this.started = true;
    if (now - this.lastSeasonCheck > 60) {
      this.lastSeasonCheck = now;
      this.updateSky();
      const season = this.seasonNow();
      if (season !== this.season) {
        this.season = season;
        this.rebuild();
      }
    }
    this.scheduleVisitors(now);
    for (const p of [...this.people.values(), ...this.extras.values()]) {
      // Time spent working earns XP by the minute.
      if (p.st === "working") {
        p.workSec += dt;
        if (p.workSec >= 60) {
          const minutes = Math.floor(p.workSec / 60);
          p.workSec -= minutes * 60;
          this.gain(p, minutes * XP.minute);
        }
      }
      if (p.dropAt && now >= p.dropAt) {
        p.dropAt = 0;
        p.carry = false;
        this.dirty.add(p);
      }
      // At work, now and then an emote pops up or they mutter something on brand.
      if (p.st === "working" && p.kind === "agent" && !p.path && p.until > now) {
        if (!p.nextEmote) p.nextEmote = now + 5 + this.random() * 25;
        else if (now >= p.nextEmote) {
          p.nextEmote = now + 20 + this.random() * 40;
          if (this.random() < 0.55 || now - p.spoke < 10) {
            p.flash = { icon: this.pick(p.persona.emotes), until: now + 3.5 };
            this.dirty.add(p);
          } else this.speak(p, this.line(p, "work"));
        }
      }
      if (p.say && p.sayT < now) {
        p.say = null;
        this.dirty.add(p);
      }
      if (p.flash && p.flash.until < now) {
        p.flash = null;
        this.dirty.add(p);
      }
      if (p.until <= now) {
        if (p.path) {
          [p.x, p.y] = p.path.at(-1)!;
          p.path = null;
        }
        this.next(p);
      }
    }
    // Hand-off meetings end on their own.
    if (now - this.lastRegroup > 2) this.regroup();
    for (const cat of this.cats) {
      if (cat.until > now) continue;
      this.dirty.add(cat);
      const dog = cat.kind === "dog";
      if (cat.path) {
        [cat.x, cat.y] = cat.path.at(-1)!;
        cat.path = null;
        cat.nap = true;
        // Dogs don't settle for long.
        cat.until = now + (dog ? 4 + this.random() * 16 : 10 + this.random() * 40);
        continue;
      }
      const L = this.layout;
      // Dogs like company: they often trot over to someone.
      const company = dog && this.random() < 0.5 ? this.pick([...this.people.values(), ...this.extras.values()].filter((o) => o.x != null && o.visitor !== "window")) : undefined;
      const target: Point = company
        ? [this.where(company)[0] + 0.5, this.where(company)[1] + 0.3]
        : this.random() < (dog ? 0.15 : 0.3) ? L.cat : [1.5 + this.random() * (L.W - 2.5), 1.5 + this.random() * (L.D - 2.5)];
      const path = this.route(cat.x, cat.y, ...target);
      if (path.length > 2) path.pop();
      cat.path = path;
      cat.t0 = now;
      cat.nap = false;
      cat.until = now + pathLength(path) / this.speed;
    }
    this.flush();
  }

  save(): SavedState {
    const records = { ...this.records };
    for (const p of this.people.values()) {
      records[p.id] = { lastMeal: p.lastMeal, xp: p.xp, done: p.done, ok: p.ok, bad: p.bad, ties: p.ties, relationships: p.relationships, since: p.since };
    }
    return { version: 1, design: this.environment.design, officeXP: this.environment.xp, stalls: this.stallCount, monitors: this.monitors, records, pods: this.pods, feed: this.feed, work: [...this.work.values()], totals: this.totals };
  }

  // ─── Seating ───────────────────────────────────────────────────────────────

  deletePod(key: string, members: string[]): boolean {
    const pod = this.layout.pods.find(p => p.key === key);
    if (!pod || pod.members.length !== members.length ||
        pod.members.some((id, i) => id !== members[i])) return false;

    // Use the server's key and roster. A team may span several separate rugs.
    const [team, offset] = JSON.parse(pod.key);
    this.pods[team].slots.splice(offset, POD_SIZE);
    if (!this.pods[team].slots.length) delete this.pods[team];
    for (const id of pod.members) {
      const p = this.people.get(id);
      if (p) this.removePerson(p);
    }
    this.rebuild();
    this.flush();
    return true;
  }

  private removePerson(p: Person): void {
    this.people.delete(p.id);
    this.dirty.delete(p);
    this.gone.push(p.id);
    this.records[p.id] = { lastMeal: p.lastMeal, xp: p.xp, done: p.done, ok: p.ok, bad: p.bad, ties: p.ties, relationships: p.relationships, since: p.since };
  }

  /** Free the desk kept for someone who's gone for good. */
  private releaseDesk(id: string): void {
    for (const pod of Object.values(this.pods)) pod.slots = pod.slots.map((s) => (s === id ? null : s));
  }

  /** Free the desks kept for anyone not on this list (deleted from office.yaml, or hidden). */
  keepDesks(known: Set<string>, profiles: Record<string, { name: string; role?: string; source: string }>): void {
    let freed = false;
    for (const pod of Object.values(this.pods)) {
      pod.slots = pod.slots.map((s) => {
        if (!s || known.has(s) || this.has(s)) return s;
        freed = true;
        return null;
      });
    }
    if (freed) this.rebuild();
    for (const item of this.layout.items) {
      if (item.k !== "desk" || !item.agent) continue;
      const profile = profiles[item.agent];
      if (!profile) continue;
      const owner = { name: profile.name, role: profile.role ?? "", source: profile.source, level: levelFor(this.people.get(item.agent)?.xp ?? this.records[item.agent]?.xp ?? 0) };
      if (JSON.stringify(item.deskOwner) !== JSON.stringify(owner)) {
        item.deskOwner = owner;
        this.layoutChanged = true;
      }
    }
  }

  /** Regroup desks by team, rebuild the floor plan if it changed, and reseat people. */
  private rebuild(): void {
    const present = [...this.people.values()].filter((p) => p.st !== "leaving");
    const teams = new Map<string, Person[]>();
    for (const p of present) {
      if (p.meetingHost) continue;
      const team = p.team || p.source;
      (teams.get(team) ?? teams.set(team, []).get(team)!).push(p);
    }

    const pods: SavedState["pods"] = {};
    let nextOrder = Math.max(0, ...Object.values(this.pods).map((p) => p.order + 1));
    // Everyone keeps their desk, even while they're out: it waits for them
    // until they're gone for good. Someone who's here but moved team gives up
    // their old desk for one in their new team's pod.
    const teamOf = new Map(present.map((p) => [p.id, p.team || p.source]));
    const helpers = new Set(present.filter((p) => p.meetingHost).map((p) => p.id));
    for (const team of Object.keys(this.pods)) if (!teams.has(team)) teams.set(team, []);
    for (const [team, members] of teams) {
      const slots = (this.pods[team]?.slots ?? []).map((s) => (s && !helpers.has(s) && (teamOf.get(s) ?? team) === team ? s : null));
      members.sort((a, b) => Number(b.lead) - Number(a.lead) || a.since - b.since || (a.id < b.id ? -1 : 1));
      for (const m of members) {
        if (slots.includes(m.id)) continue;
        const free = slots.indexOf(null);
        if (free >= 0) slots[free] = m.id;
        else slots.push(m.id);
      }
      while (slots.length && slots.at(-1) === null) slots.pop();
      pods[team] = { order: this.pods[team]?.order ?? nextOrder++, slots };
    }
    this.pods = pods;

    const inputs: PodInput[] = [];
    for (const [team, { slots }] of Object.entries(pods).sort((a, b) => a[1].order - b[1].order)) {
      if (!slots.length) continue;
      for (let i = 0; i < slots.length; i += POD_SIZE) {
        inputs.push({ key: JSON.stringify([team, i]), name: i ? `${team} (${i / POD_SIZE + 1})` : team, slots: slots.slice(i, i + POD_SIZE) });
      }
    }

    // Rooms for everyone with a desk, here or not, so the office keeps its shape while they're out.
    const desked = Object.values(pods).reduce((n, pod) => n + pod.slots.filter(Boolean).length, 0);
    this.stallCount = Math.max(this.stallCount, roomsFor(desked + helpers.size));
    const layout = buildLayout(inputs, roomsFor(Math.max(present.length - helpers.size, desked)), { diners: present.length, stalls: this.stallCount, season: this.season, reception: !!this.managerProfile, savedSites: this.monitors.length });
    const shape = JSON.stringify([layout.W, layout.D, layout.items, layout.pods]);
    const changed = shape !== this.shape;
    if (changed) this.layoutChanged = true;
    this.shape = shape;
    const previous = new Map(this.layout?.items.map(item => [item.agent, item.deskOwner]));
    for (const item of layout.items) {
      if (item.k !== "desk" || !item.agent) continue;
      const p = this.people.get(item.agent);
      const owner = p ? { name: p.name, role: p.role, source: p.source, level: levelFor(p.xp) } : previous.get(item.agent);
      if (owner) item.deskOwner = owner;
      if (p && JSON.stringify(owner) !== JSON.stringify(previous.get(item.agent))) this.layoutChanged = true;
    }
    this.layout = layout;
    this.route = makeRouter(layout);
    if (changed) {
      // Rooms may have moved: start meetings afresh in the new floor plan.
      this.meetings.clear();
      for (const p of this.people.values()) {
        p.meeting = null;
        p.place = null;
      }
    }

    for (const p of this.people.values()) {
      const desk = layout.desks[p.id] ?? null;
      const moved = JSON.stringify(desk) !== JSON.stringify(p.desk);
      p.desk = desk;
      if (changed && p.x != null) {
        this.halt(p);
        p.x = Math.min(p.x, layout.W - 0.5);
        p.y = Math.min(p.y!, layout.D - 0.5);
        this.dirty.add(p);
      }
      if (p.st === "leaving") {
        if (changed) this.behave(p);
      } else if (moved || changed || p.x == null) {
        this.behave(p, true);
      }
    }

    this.regroup();

    const petCount = this.pet !== "none" && this.people.size ? Math.min(6, 1 + Math.floor(this.people.size / 25)) : 0;
    const kindAt = (i: number): "cat" | "dog" => (this.pet === "both" ? (i % 2 ? "dog" : "cat") : this.pet === "dog" ? "dog" : "cat");
    this.cats = this.cats.filter((c, i) => c.kind === kindAt(i));
    while (this.cats.length < petCount) {
      const i = this.cats.length;
      this.cats.push({ id: "cat" + i, kind: kindAt(i), x: layout.cat[0], y: layout.cat[1], path: null, t0: 0, dir: 0, nap: true, until: 0 });
    }
    this.cats.length = petCount;
    // The manager and anyone at reception follow the floor plan too.
    for (const p of this.extras.values()) {
      if (changed && p.x != null) {
        this.halt(p);
        p.x = Math.min(p.x, layout.W - 0.5);
        p.y = Math.min(p.y!, layout.D - 0.5);
      }
      if (p.kind === "manager") {
        p.desk = layout.reception ? { seat: layout.reception.seat, side: layout.reception.front[0] } : null;
        if (changed || !p.q.length) this.managerIdle(p, true);
      } else if (p.kind === "owner") {
        if (changed) this.seatOwner();
      } else if (changed) {
        p.interviewRoom = undefined;
        this.queue(p, p.act, p.visitor === "window" ? [{ end: true }] : [{ go: layout.lift }, { end: true }]);
      }
    }
    if (changed) {
      for (const cat of this.cats) {
        cat.path = null;
        [cat.x, cat.y] = layout.cat;
        cat.nap = true;
        cat.until = this.now + 5;
        this.dirty.add(cat);
      }
    }
  }

  private reshuffleApprovals(): void {
    const line = [...this.people.values()].filter((p) => p.st === "waiting").map((p) => p.id).join();
    if (line === this.approvalLine) return;
    this.approvalLine = line;
    for (const p of this.people.values()) if (p.st === "waiting") this.behave(p);
  }

  // ─── Reception ─────────────────────────────────────────────────────────────

  private seasonNow(): Season | null {
    if (this.seasonal === false) return null;
    if (this.seasonal !== true) return this.seasonal;
    return seasonFor(new Date(this.now * 1000), this.timezone);
  }

  private person(id: string, kind: Person["kind"], profile: Profile): Person {
    return {
      id, kind, ...profile, xp: 0, done: 0, ok: 0, bad: 0, ties: {}, since: this.now,
      x: null, y: null, path: null, t0: 0, dir: 1, pose: "stand", icon: null, mug: false,
      q: [], until: 0, spot: null, desk: null,
      st: "idle", act: "", task: null, tool: null, ask: null, error: null, spent: 0, budget: 0, activity: null,
      say: null, sayT: 0, spoke: 0, flash: null, recentlyDone: new Set(), workSec: 0,
      with: [], meeting: null, place: null, pace: 1, carry: false, checkIn: false, rushUntil: 0, nextEmote: 0, dropAt: 0,
    };
  }

  /** You: always at your desk, working away, saying nothing. */
  private seatOwner(): void {
    const old = this.extras.get(OWNER_ID);
    const profile = this.ownerProfile;
    if (!profile) {
      if (old) {
        this.extras.delete(OWNER_ID);
        this.gone.push(OWNER_ID);
      }
      return;
    }
    const p = old ?? this.person(OWNER_ID, "owner", profile);
    if (old) Object.assign(old, profile);
    const seat = this.layout.study.seat;
    p.desk = { seat, side: this.layout.door };
    this.halt(p);
    [p.x, p.y] = seat;
    p.xp = 25 * 11 * 11; // the corner office comes with the best desk
    p.st = "working";
    this.extras.set(OWNER_ID, p);
    this.queue(p, "At your desk", [{ wait: FOREVER, pose: "type", dir: 0 }]);
    this.dirty.add(p);
  }

  /** Put the configured manager behind reception (or send them home). */
  private hireManager(): void {
    const old = this.extras.get(MANAGER_ID);
    const profile = this.managerProfile;
    if (!profile) {
      if (old) {
        this.extras.delete(MANAGER_ID);
        this.gone.push(MANAGER_ID);
        this.rebuild();
      }
      return;
    }
    if (old) {
      Object.assign(old, profile);
      this.dirty.add(old);
      return;
    }
    if (!this.layout.reception) this.rebuild();
    const m = this.person(MANAGER_ID, "manager", profile);
    const R = this.layout.reception!;
    m.desk = { seat: R.seat, side: R.front[0] };
    [m.x, m.y] = R.seat;
    this.extras.set(MANAGER_ID, m);
    this.managerIdle(m, true);
  }

  /** Mostly at the front desk; now and then a coffee, a walk round with the watering can, or the pet. */
  private managerIdle(m: Person, stay: boolean): void {
    const seat = m.desk?.seat;
    if (!seat) return;
    const atDesk: Step[] = [{ go: seat }, { wait: 30 + this.random() * 60, dir: 1 }];
    const roll = this.random();
    if (stay || roll < 0.55) return this.queue(m, "At reception", atDesk);
    const S = this.layout.spots;
    if (roll < 0.75 && S.coffee.length) {
      return this.queue(m, "Getting coffee", [{ go: this.pick(S.coffee) }, { wait: 4, dir: 3 }, { go: seat, mug: true }, { wait: 30, dir: 1, icon: "cup" }]);
    }
    if (roll < 0.9) {
      const plants = this.layout.items.filter((it) => it.k === "plant");
      const plant = plants.length ? this.pick(plants) : null;
      if (plant) return this.queue(m, "Watering the plants", [{ go: [plant.x + 0.6, plant.y + 0.6] }, { wait: 4, dir: 3, icon: "drop" }, ...atDesk]);
    }
    const pet = this.cats.length ? this.pick(this.cats) : null;
    if (pet) {
      this.haltCat(pet);
      pet.until = this.now + 14;
      pet.nap = false;
      this.dirty.add(pet);
      return this.queue(m, `Fussing the ${pet.kind}`, [{ go: [pet.x, Math.max(0.6, pet.y - 0.6)] }, { wait: 5, dir: 1, icon: "heart" }, ...atDesk]);
    }
    this.queue(m, "At reception", atDesk);
  }

  private scheduleVisitors(now: number): void {
    const forYou = this.extras.has(OWNER_ID);
    if (!this.visitors || !this.extras.has(MANAGER_ID) || (!this.people.size && !forYou)) return;
    // Cleaning runs independently so it never displaces a delivery or guest.
    if (!this.nextCleaning) this.nextCleaning = now + this.visitors * 60 * (0.5 + this.random());
    if (now >= this.nextCleaning) {
      this.nextCleaning = now + this.visitors * 60 * (0.5 + this.random());
      if (![...this.extras.values()].some(p => p.cleaning)) {
        this.spawnVisitor(this.cleaner);
        this.cleaner = this.cleaner === "vacuum" ? "mop" : "vacuum";
      }
    }
    if (!this.nextVisit) this.nextVisit = now + this.visitors * 60 * (0.6 + this.random() * 0.8);
    this.scheduleCameo(now);
    if (now < this.nextVisit || [...this.extras.values()].some(p => p.interviewRoom)) return;
    this.nextVisit = now + this.visitors * 60 * (0.6 + this.random() * 0.8);
    // Now and then the parcel's for you; with nobody else in, it always is.
    const roll = this.random();
    this.spawnVisitor(!this.people.size || (forYou && roll < 0.25) ? "parcel" : roll < 0.6 ? "delivery" : "guest");
  }

  /** Draw without replacement so even the rarer visitors get a turn. */
  private scheduleCameo(now: number): void {
    const interval = () => this.visitors * 30 * (0.65 + this.random() * 0.7);
    if (!this.nextCameo) this.nextCameo = now + interval();
    if (now < this.nextCameo) return;
    this.nextCameo = now + interval();
    if ([...this.extras.values()].some(p => p.visitor)) return;
    const date = new Date(now * 1000);
    let hour: number;
    try {
      hour = Number(new Intl.DateTimeFormat("en-GB", {
        timeZone: this.timezone, hour: "2-digit", hourCycle: "h23",
      }).format(date));
    } catch {
      hour = date.getHours();
    }
    const canGather = this.availableAgents().length > 0;
    const choices = (Object.keys(VISITORS) as Visitor[]).filter(kind => {
      if (kind === "guard") return hour >= 21 || hour < 6;
      if (kind === "window") return this.layout.items.some(i => i.k === "window");
      if (kind === "candidate") return this.nextVisit > now && this.extras.get(MANAGER_ID)?.act === "At reception" && this.freeInterviewRoom();
      if (kind === "photographer" || kind === "pizza") return canGather;
      return true;
    });
    if (choices.every(k => this.seenVisitors.has(k))) this.seenVisitors.clear();
    const kind = this.pick(choices.filter(k => !this.seenVisitors.has(k)));
    this.seenVisitors.add(kind);
    this.spawnVisitor(kind);
  }

  private freeInterviewRoom(): Room | undefined {
    return this.layout.rooms.find(r => !this.meetings.has(r.key) &&
      ![...this.extras.values()].some(p => p.interviewRoom === r.key));
  }

  private availableAgents(): Person[] {
    return [...this.people.values()].filter(p =>
      p.st === "idle" && p.desk && !p.meeting && !p.checkIn && p.pose !== "nap" && !p.path &&
      p.diningSeat == null && p.stall == null && p.sink == null && !p.conversation && !p.gathering);
  }

  private cameo(kind: Visitor, m: Person, front: Point[]): void {
    const { lift, spots, items, desks } = this.layout;
    const room = kind === "candidate" ? this.freeInterviewRoom() : undefined;
    if (kind === "candidate" && !room) return;
    const [name, act, shirt, shirt2, style] = VISITORS[kind];
    const v = this.person(`visitor:${++this.visitSeq}`, "visitor", {
      name, source: "office", role: act, team: "", lead: false, boss: null,
      look: { ...m.look, shirt, shirt2, hat: shirt, style, pants: "#34384d",
        glasses: kind === "photographer", beard: kind === "maintenance" },
      traits: [], likes: m.likes, lines: [], url: null, persona: m.persona,
    });
    v.visitor = kind;
    [v.x, v.y] = lift;
    const steps: Step[] = [];
    if (kind === "window") {
      const windows = items.filter(i => i.k === "window");
      if (!windows.length) return;
      const pane = this.pick(windows);
      v.x = pane.x;
      v.y = pane.y;
      steps.push({ wait: 14, dir: 0 }, { end: true });
    } else {
      if (kind === "maintenance") {
        steps.push({ go: spots.coffee[0] }, { wait: 8, dir: 3, icon: "gear" },
          { wait: 2, dir: 3, icon: "tick", say: "Good as new!" });
      } else if (kind === "guard" || kind === "pest") {
        const aisles = Object.values(desks).map(d => d.side);
        const stops = [spots.board[1], ...(aisles.length ? [this.pick(aisles)] : []), spots.cooler[0], front[0]];
        for (const [i, go] of stops.entries()) {
          steps.push({ go, rush: kind === "pest" }, { wait: kind === "pest" ? 0.8 : 3, dir: i % 4 });
        }
        if (kind === "pest") steps.push({ wait: 2, dir: 0, icon: "tick", say: "Gotcha!" });
      } else if (kind === "candidate" && room) {
        v.interviewRoom = room.key;
        const [guest, host] = room.places;
        const travel = (from: Point, to: Point) => pathLength(this.route(...from, ...to)) / this.speed;
        const arrival = travel(lift, front[1]);
        const manager = this.where(m);
        const meet = Math.max(arrival + 5, travel(manager, front[2]) + 2);
        const seated = Math.max(meet + travel(front[2], host.at), meet + 1 + travel(front[1], guest.at));
        steps.push({ go: front[1] }, { wait: meet + 1 - arrival, dir: 0, say: "I’m here for my interview.", icon: "dots" },
          { go: guest.at }, { wait: seated + 12 - meet - 1 - travel(front[1], guest.at), pose: "sit", dir: guest.dir, say: "Nice to meet you!" });
        this.queue(m, "Hosting an interview", [
          { go: front[2] }, { wait: meet - travel(manager, front[2]), dir: 2, say: "Right this way!" },
          { go: host.at }, { wait: seated + 12 - meet - travel(front[2], host.at), pose: "sit", dir: host.dir, icon: "clipboard" },
          { go: m.desk!.seat }, { wait: 5, dir: 1 },
        ]);
      } else if (kind === "pizza" || kind === "photographer") {
        const [x, y] = spots.board[1];
        steps.push({ go: [x, y + 2.15] }, { gather: kind });
      }
      steps.push({ go: lift }, { end: true });
    }
    this.extras.set(v.id, v);
    this.queue(v, act, steps);
  }

  /** Invite only agents who are free when the visitor arrives. Account for their walk. */
  private gather(v: Person, kind: "pizza" | "photographer"): void {
    const photo = kind === "photographer";
    const guests = this.availableAgents().sort((a, b) =>
      Math.hypot(a.x! - v.x!, a.y! - v.y!) - Math.hypot(b.x! - v.x!, b.y! - v.y!)).slice(0, 4);
    const group = guests.map((p, i) => {
      // A diagonal in tile space reads as a row facing the camera on screen.
      const offset = (i - (guests.length - 1) / 2) * 0.58;
      const at: Point = [v.x! + offset, v.y! - 1.65 - offset];
      return { p, at, walk: pathLength(this.route(p.x!, p.y!, ...at)) / this.speed };
    });
    const ready = Math.max(1, ...group.map(g => g.walk)) + 1;
    for (const { p, at, walk } of group) {
      this.queue(p, photo ? "Posing for a photo" : "Pizza break", [
        { go: at }, { wait: ready - walk + (photo ? 3 : 6), dir: 1, icon: photo ? "star" : "heart", effect: photo ? "pose" : "slice" },
        { go: p.desk!.seat }, { wait: 6, dir: 0, pose: "sit" },
      ]);
      p.gathering = true;
    }
    if (photo) {
      v.q.unshift({ wait: ready, dir: 3, say: group.length ? "Group photo!" : "Office portrait!" },
        { wait: 1.5, dir: 3, say: "Cheese!" }, { wait: 0.35, dir: 3, effect: "flash" }, { wait: 1, dir: 3 });
    } else {
      v.q.unshift({ wait: ready, dir: 3, say: "Pizza’s here!" }, { wait: 6, dir: 3, effect: "serve" });
    }
  }

  private spawnVisitor(kind: Visit): void {
    const m = this.extras.get(MANAGER_ID);
    const R = this.layout.reception;
    if (!m || !R) return;
    if (kind === "vacuum" || kind === "mop") {
      const vacuum = kind === "vacuum";
      const look: Look = vacuum
        ? { ...m.look, shirt: "#39b6a5", shirt2: "#217576", pants: "#354660", style: "cap", hat: "#278c89", glasses: false, beard: false }
        : { ...m.look, shirt: "#8694ef", shirt2: "#5354a2", pants: "#343456", style: "bun", glasses: true, beard: false };
      const v = this.person(`visitor:${++this.visitSeq}`, "visitor", {
        name: vacuum ? "Cleaner" : "Custodian", source: "office", role: "Housekeeping", team: "",
        lead: false, boss: null, look, traits: [], likes: m.likes, lines: [], url: null, persona: m.persona,
      });
      v.cleaning = kind;
      const { lift, spots, desks } = this.layout;
      [v.x, v.y] = lift;
      this.extras.set(v.id, v);
      const aisles = Object.values(desks).map(d => d.side);
      const stops = vacuum
        ? [R.front[0], this.pick(aisles.length ? aisles : spots.board), this.pick(spots.lobby)]
        : [this.pick(spots.cooler), this.pick(spots.coffee), R.front[2]];
      const steps: Step[] = [];
      for (const go of stops) {
        steps.push({ go }, { wait: 3, dir: 0 }, { wait: 3, dir: 1 });
      }
      this.queue(v, vacuum ? "Vacuuming" : "Mopping", [...steps, { go: lift }, { end: true }]);
      return;
    }
    if (kind !== "parcel" && kind !== "guest" && kind !== "delivery") return this.cameo(kind, m, R.front);
    const you = kind === "parcel" ? this.extras.get(OWNER_ID) : undefined;
    if (kind === "parcel" && !you) return;
    const host = you ?? this.pick([...this.people.values()].filter((p) => p.desk && p.st !== "leaving"));
    if (!host) return;
    const n = ++this.visitSeq;
    const courier = kind !== "guest";
    const look: Look = courier
      ? { ...m.look, shirt: "#8a5a2b", shirt2: "#6e4520", pants: "#4b3621", style: "cap", hat: "#e0a83a", glasses: false }
      : { ...this.pick([...this.people.values()]).look, style: this.pick(["short", "bob", "long", "bald", "fluff"] as const) };
    const v = this.person(`visitor:${n}`, "visitor", {
      name: courier ? "Courier" : "Guest", source: "office", role: courier ? "Delivery" : `Visiting ${host.name}`, team: "",
      lead: false, boss: null, look, traits: [], likes: m.likes, lines: [], url: null, persona: m.persona,
    });
    [v.x, v.y] = this.layout.lift;
    this.extras.set(v.id, v);
    const spot = R.front[1] ?? R.front[0];
    const [lx, ly] = this.layout.lift;
    const walk = pathLength(this.route(lx, ly, ...spot)) / this.speed;
    const talk = courier ? 4 : 9;
    if (courier) {
      this.queue(v, "Delivering a parcel", [
        { go: spot, carry: true }, { wait: talk, dir: 3, say: this.pick(COURIER), carry: false }, { go: this.layout.lift }, { end: true },
      ]);
      const signFor: Step[] = [
        { go: m.desk!.seat }, { wait: Math.max(0.5, walk - pathLength(this.route(m.x!, m.y!, ...m.desk!.seat)) / this.speed), dir: 1 },
        { wait: talk, dir: 1, say: you ? "Thanks! That’s for the boss." : "Thanks! I’ll take that." },
      ];
      if (you) {
        // Through your door (it opens for them) to hand it to you at your desk, and back out.
        const S = this.layout.study;
        this.queue(m, "Taking you a parcel", [
          ...signFor,
          { go: S.outside, carry: true }, { wait: 0.5, dir: 3, carry: true }, { go: S.inside, carry: true }, { go: S.beside, carry: true },
          { wait: 3, dir: 3, say: this.pick(FOR_YOU), carry: false, give: OWNER_ID },
          { go: S.inside }, { go: S.outside },
        ]);
        this.post("visitor", m, `A parcel arrived for you. ${m.name} is bringing it up`);
      } else {
        this.queue(m, "Signing for a parcel", [
          ...signFor,
          { go: host.desk!.side, carry: true }, { wait: 3, dir: 3, say: `This came for you, ${host.name}.`, carry: false },
        ]);
        this.post("visitor", m, `A parcel arrived for ${host.name}`);
      }
    } else {
      this.queue(v, `Visiting ${host.name}`, [
        { go: spot }, { wait: talk, dir: 3, say: this.pick(GUESTS).replace("{name}", host.name) }, { go: this.layout.lift }, { end: true },
      ]);
      this.queue(m, "Welcoming a guest", [
        { go: m.desk!.seat }, { wait: Math.max(0.5, walk + 1.5 - pathLength(this.route(m.x!, m.y!, ...m.desk!.seat)) / this.speed), dir: 1 },
        { wait: talk - 1.5, dir: 1, say: this.pick(GREETINGS) },
      ]);
      this.post("visitor", m, `A guest dropped by to see ${host.name}`);
    }
  }

  // ─── Behaviour ─────────────────────────────────────────────────────────────

  private activityText(p: Person): string {
    const meeting = this.meetingText(p);
    if (p.st === "working") {
      const doing = p.activity || p.task?.title || "Working";
      return meeting ? `${meeting} · ${doing}` : doing;
    }
    return meeting ? `In ${meeting}` : p.act;
  }

  private meetingText(p: Person): string | null {
    const m = p.meeting ? this.meetings.get(p.meeting) : undefined;
    if (!m) return null;
    const others = m.members.filter((id) => id !== p.id).map((id) => this.people.get(id)?.name).filter(Boolean) as string[];
    const names = others.length <= 2 ? others.join(" and ") : `${others.slice(0, -1).join(", ")} and ${others.at(-1)}`;
    return `${m.room.name} with ${names}`;
  }

  // ─── Meetings ──────────────────────────────────────────────────────────────

  /**
   * Works out who is working together and gives each group a meeting room:
   * agents working with each other (StatusEvent.with), agents from the same
   * source working on the same task, and a hand-off's two agents for a short
   * while. Everyone whose meeting changed goes there, or back to their desk.
   */
  private regroup(): void {
    this.lastRegroup = this.now;
    this.handoffs = this.handoffs.filter(([, , until]) => until > this.now);
    const reserved = new Set([...this.extras.values()].map(p => p.interviewRoom));
    const rooms = this.layout.rooms.filter(r => !reserved.has(r.key));

    // Union-find over the people who can be in a meeting.
    const parent = new Map<string, string>();
    const find = (id: string): string => {
      let r = id;
      while (parent.get(r) !== r) r = parent.get(r)!;
      parent.set(id, r);
      return r;
    };
    const join = (a: string, b: string) => {
      if (parent.has(a) && parent.has(b)) parent.set(find(a), find(b));
    };
    const inHandoff = new Set(this.handoffs.flatMap(([a, b]) => [a, b]));
    for (const p of this.people.values()) {
      if (p.desk && (p.st === "working" || (p.st === "idle" && inHandoff.has(p.id)))) parent.set(p.id, p.id);
    }
    for (const p of this.people.values()) {
      if (!p.meetingHost || (p.st !== "idle" && p.st !== "working")) continue;
      const host = this.people.get(p.meetingHost);
      if (!host?.desk || (host.st !== "idle" && host.st !== "working")) continue;
      if (!parent.has(host.id)) parent.set(host.id, host.id);
      parent.set(p.id, host.id);
    }
    const byTask = new Map<string, string>();
    for (const id of parent.keys()) {
      const p = this.people.get(id)!;
      for (const w of p.with) join(id, w);
      if (p.st === "working" && p.task) {
        const key = `${p.source}|${p.task.id}`;
        if (byTask.has(key)) join(id, byTask.get(key)!);
        else byTask.set(key, id);
      }
    }
    for (const [a, b] of this.handoffs) join(a, b);

    const groups = new Map<string, string[]>();
    for (const id of parent.keys()) (groups.get(find(id)) ?? groups.set(find(id), []).get(find(id))!).push(id);
    const wanted = [...groups.values()].filter((g) => g.length > 1).sort((a, b) => b.length - a.length);

    // Keep groups in the room they already have; find the nearest free room for new ones.
    const next = new Map<string, Meeting>();
    const fresh: string[][] = [];
    for (const members of wanted) {
      const counts = new Map<string, number>();
      for (const id of members) {
        const m = this.people.get(id)!.meeting;
        if (m && this.meetings.has(m) && !next.has(m)) counts.set(m, (counts.get(m) ?? 0) + 1);
      }
      const keep = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
      if (keep) next.set(keep, { room: this.meetings.get(keep)!.room, members });
      else fresh.push(members);
    }
    for (const members of fresh) {
      const desks = members.flatMap((id) => {
        const seat = this.people.get(id)?.desk?.seat;
        return seat ? [seat] : [];
      });
      const cx = desks.reduce((s, d) => s + d[0], 0) / desks.length;
      const cy = desks.reduce((s, d) => s + d[1], 0) / desks.length;
      const room = rooms
        .filter((r) => !next.has(r.key))
        .sort((a, b) => Math.hypot(a.centre[0] - cx, a.centre[1] - cy) - Math.hypot(b.centre[0] - cx, b.centre[1] - cy))[0];
      if (!room) continue; // every room's busy: they work from their desks
      next.set(room.key, { room, members });
      const who = [...members].sort().join();
      const last = this.announced.get(who);
      this.announced.set(who, this.now);
      if (this.announced.size > 200) this.announced.delete(this.announced.keys().next().value!);
      if (last != null && this.now - last < 180) continue;
      const names = members.map((id) => this.people.get(id)!.name);
      const list = names.length <= 2 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
      this.post("meeting", this.people.get(members[0])!, `${list} are meeting in ${room.name}`);
    }

    // Seat everyone: keep their place if they had one in the same room; chairs first.
    const placed = new Map<string, { meeting: string; place: Place }>();
    for (const [key, m] of next) {
      const taken = new Set<Place>();
      const stay = m.members.filter((id) => this.people.get(id)!.meeting === key && this.people.get(id)!.place);
      for (const id of stay) taken.add(this.people.get(id)!.place!);
      for (const id of stay) placed.set(id, { meeting: key, place: this.people.get(id)!.place! });
      for (const id of m.members) {
        if (placed.has(id)) continue;
        const place = m.room.places.find((pl) => !taken.has(pl));
        if (!place) break; // a full room: the rest stay at their desks
        taken.add(place);
        placed.set(id, { meeting: key, place });
      }
      m.members = m.members.filter((id) => placed.has(id));
    }
    this.meetings = next;

    for (const p of this.people.values()) {
      const want = placed.get(p.id);
      if ((want?.meeting ?? null) === p.meeting && (want?.place ?? null) === p.place) continue;
      p.meeting = want?.meeting ?? null;
      p.place = want?.place ?? null;
      if (p.st !== "leaving") this.behave(p);
    }
    // Names in "In Room 2 with …" change as people come and go.
    for (const m of this.meetings.values()) {
      for (const id of m.members) {
        const p = this.people.get(id)!;
        const act = this.activityText(p);
        if (act !== p.act) {
          p.act = act;
          this.dirty.add(p);
        }
      }
    }
  }

  /** Decide what an agent does for its current status. `resume` = after a reseat. */
  private behave(p: Person, resume = false): void {
    if (p.x == null) {
      // Newcomers arrive by lift once the office is running.
      [p.x, p.y] = this.started ? this.layout.lift : p.desk?.seat ?? this.layout.lift;
    }
    if (resume && !this.started && p.desk) [p.x, p.y] = p.desk.seat;
    const L = this.layout;
    if (p.st === "leaving") return this.queue(p, "Leaving", [{ go: L.lift }, { end: true }]);
    const seat = p.desk?.seat;
    if (!seat && !p.meetingHost) return;
    const fallback = seat ?? this.people.get(p.meetingHost!)?.desk?.side ?? L.lift;
    const sit = (extra: Partial<Extract<Step, { wait: number }>> = {}): Step[] => [{ go: fallback }, { wait: FOREVER, pose: seat ? "sit" : "stand", dir: 0, ...extra }];

    if (p.id === "@ops") {
      const job = this.monitors.find(m => m.id === this.repairing && m.state === "repairing") ??
        this.monitors.find(m => m.state === "repairing");
      this.repairing = job?.id ?? null;
      if (!job) {
        if (p.flash?.icon === "alert" && p.flash.until > this.now) {
          return this.queue(p, "Responding to an outage", [{ wait: p.flash.until - this.now, icon: "alert" }, ...sit({ wait: 30 })]);
        }
        return this.queue(p, "Monitoring sites", sit({ wait: 30 }));
      }
      const rack = job.slot;
      return this.queue(p, "Repairing " + job.name, [
        { go: L.servers.spots[rack], rush: true }, { wait: 5, icon: "gear", dir: 3 }, { repaired: job.id },
      ]);
    }

    // In a meeting: go to their place in the room and stay until it ends.
    if (p.place && (p.st === "working" || p.st === "idle")) {
      const place = p.place;
      this.queue(p, this.activityText(p), [
        { go: place.at },
        { wait: FOREVER, pose: place.sit ? "sit" : "stand", dir: place.dir, icon: "dots", talk: true },
      ]);
      return;
    }

    if (!seat && (p.st === "idle" || p.st === "working")) return this.queue(p, "Waiting to meet", sit());

    switch (p.st) {
      case "working":
        this.queue(p, this.activityText(p), sit({ pose: "type" }));
        if (!resume && this.random() < 0.3) this.speak(p, this.line(p, "work"));
        return;
      case "paused":
        return this.queue(p, "Paused", sit({ pose: "nap", icon: "pause" }));
      case "failed":
        return this.queue(p, "Last run failed", sit({ icon: "bang" }));
      case "waiting": {
        const place = [...this.people.values()].filter((o) => o.st === "waiting").indexOf(p);
        const spot = L.spots.queue[place];
        return this.queue(p, "Needs your decision", spot ? [{ go: spot }, { wait: FOREVER, dir: 3, icon: "bang" }] : sit({ icon: "bang" }));
      }
      case "blocked": {
        const boss = this.bossOf(p);
        const visit: Step[] = boss?.desk && !resume ? [{ go: boss.desk.side }, { wait: 12, dir: 3, icon: "ask", say: this.line(p, "stuck") }] : [];
        return this.queue(p, "Stuck", [...visit, ...sit({ icon: "ask" })]);
      }
      default:
        this.idle(p, true);
    }
  }

  /** Who a blocked agent goes to: reportsTo, else the team lead. */
  private bossOf(p: Person): Person | undefined {
    const direct = p.boss ? this.people.get(p.boss) : undefined;
    if (direct && direct !== p && direct.st !== "leaving") return direct;
    return [...this.people.values()].find((o) => o !== p && o.lead && (o.team || o.source) === (p.team || p.source) && o.st !== "leaving");
  }

  private idle(p: Person, stayAtDesk: boolean): void {
    const S = this.layout.spots;
    const seat = p.desk!.seat;
    const between = (a: number, b: number) => a + this.random() * (b - a);
    const atDesk: Step[] = [{ go: seat }, { wait: between(8, 20), pose: "sit", dir: 0 }];
    if (stayAtDesk) return this.queue(p, "At their desk", atDesk);

    if (this.kitchenBreak(p)) return;
    if (p.id === "@ops") return this.behave(p);
    const draw = this.random();
    if (draw >= 0.94 && this.bathroomBreak(p)) return;

    if (this.environment.xp >= UPGRADES[0].xp && draw < .09) {
      const free = this.layout.items.filter(it => it.k === "counter" && installed(this.environment, it.upgrade!) >= 0 &&
        ![...this.people.values()].some(other => other.spot?.[0] === it.x + .65 && other.spot[1] === it.y + 1.55));
      if (free.length) {
        const unit = this.pick(free);
        const index = installed(this.environment, unit.upgrade!);
        const spot: Point = [unit.x + .65, unit.y + 1.55];
        const actions = ["Watering the herbs", "Getting a drink", "Making espresso", "Feeding the fish", "Choosing a snack", "Playing an arcade game"];
        this.queue(p, actions[index], [{go:spot}, {wait: index === 5 ? 20 : 8, dir:3}, ...atDesk]);
        p.spot = spot;
        return;
      }
    }
    const likes = Object.entries(p.likes) as Array<[Activity, number]>;
    let roll = (draw < 0.94 ? draw / 0.94 : this.random()) * likes.reduce((sum, [, w]) => sum + w, 0);
    let choice: Activity = "desk";
    for (const [k, w] of likes) {
      if ((roll -= w) <= 0) {
        choice = k;
        break;
      }
    }
    // Ops people look in on the servers now and then.
    if (p.persona.id === "ops" && this.random() < 0.3) {
      const rack = this.near(p, this.layout.servers.spots);
      if (rack) {
        this.queue(p, "Checking on the servers", [{ go: rack }, { wait: between(8, 16), dir: 3, icon: "dots" }]);
        p.spot = rack;
        return;
      }
    }
    const places: Partial<Record<Activity, Point[]>> = { coffee: S.coffee, window: S.window, board: S.board, read: S.shelf, nap: S.sofa, cooler: S.cooler };
    const place = places[choice];
    const spot = place ? this.near(p, place) : null;
    if (place && !spot) return this.queue(p, "At their desk", atDesk);

    let act: string;
    let steps: Step[];
    switch (choice) {
      case "coffee":
        act = p.traits.includes("Tea, never coffee") ? "Making tea" : "Getting coffee";
        steps = [{ go: spot! }, { wait: 4, dir: 3 }, { go: seat, mug: true }, { wait: between(6, 12), pose: "sit", dir: 0, icon: "cup" }];
        break;
      case "window":
        act = "Staring out of the window";
        steps = [{ go: spot! }, { wait: between(7, 15), dir: 2, icon: "dots" }];
        break;
      case "board":
        act = "Looking over the board";
        steps = [{ go: spot! }, { wait: between(6, 12), dir: 3, icon: "dots" }];
        break;
      case "nap":
      case "read": {
        const nap = choice === "nap";
        const sofa = nap ? spot : this.near(p, S.sofa);
        steps = [
          ...(nap ? [] : [{ go: spot! }, { wait: 3, dir: 2 }]),
          ...(sofa ? [{ go: [sofa[0] + 0.65, sofa[1]] as Point }, { go: sofa, raw: true }, { wait: between(14, 30), pose: (nap ? "nap" : "sofa") as Pose, dir: 0, icon: (nap ? "zzz" : "book") as Icon }] : []),
        ];
        this.queue(p, nap ? "Having a nap" : "Reading", steps);
        p.spot = sofa || spot;
        return;
      }
      case "cooler": {
        // Bring someone else who's at a loose end, if anyone is.
        const friend = this.pick([...this.people.values()].filter((o) =>
          o !== p && o.st === "idle" && o.desk && !o.meeting && !o.checkIn && o.diningSeat == null && o.stall == null && o.sink == null && !o.gathering && !o.act.startsWith("Chatting")));
        const other = friend ? this.near(friend, S.cooler.filter((c) => c !== spot)) : null;
        if (friend && other) {
          const face = (a: Point, b: Point) => (Math.abs(b[0] - a[0]) > Math.abs(b[1] - a[1]) ? (b[0] > a[0] ? 0 : 2) : b[1] > a[1] ? 1 : 3);
          const chat = between(10, 18);
          const conversation: Conversation = {};
          this.queue(friend, `Chatting by the water cooler with ${p.name}`, [{ go: other }, { wait: chat, dir: face(other, spot!), icon: "dots", talk: true, conversation }]);
          friend.spot = other;
          act = `Chatting by the water cooler with ${friend.name}`;
          steps = [{ go: spot! }, { wait: chat + 2, dir: face(spot!, other), icon: "dots", talk: true, conversation }];
        } else {
          act = "Getting some water";
          steps = [{ go: spot! }, { wait: 4, dir: 3, icon: "drop" }, { go: seat }, { wait: between(6, 12), pose: "sit", dir: 0 }];
        }
        break;
      }
      case "chat": {
        const others = [...this.people.values()].filter((o) => o !== p && o.desk && o.st === "idle" && !o.meeting && !o.checkIn && o.act === "At their desk" && o.pose === "sit");
        if (!others.length) return this.queue(p, "At their desk", atDesk);
        const friend = this.pick(others);
        const conversation: Conversation = {};
        const duration = between(5, 9);
        this.queue(friend, `Chatting to ${p.name}`, [
          { wait: duration + 5, pose: "sit", dir: 0, icon: "dots", conversation },
        ]);
        act = `Chatting to ${friend.name}`;
        steps = [{ go: friend.desk!.side }, { wait: duration, dir: 3, icon: "dots", talk: true, conversation }];
        break;
      }
      case "cat":
        if (this.cats.length) {
          const cat = this.pick(this.cats);
          this.haltCat(cat);
          cat.until = this.now + 16;
          cat.nap = false;
          this.dirty.add(cat);
          act = `Fussing the ${cat.kind}`;
          steps = [{ go: [cat.x, Math.max(0.6, cat.y - 0.6)] }, { wait: 5, dir: 1, icon: "heart" }];
          break;
        }
      // falls through
      default:
        act = "At their desk";
        steps = atDesk;
    }
    this.queue(p, act, steps);
    p.spot = spot;
  }

  // Resolve the local date once per minute for the entire roster. An agent
  // that was busy can still catch the current meal when they become free.
  private mealClock = "";
  private meal?: { key: string; name: string };
  private kitchenBreak(p: Person): boolean {
    const clock = this.timezone + "/" + Math.floor(this.now / 60);
    if (clock !== this.mealClock) {
      this.mealClock = clock;
      const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone: this.timezone, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", hourCycle: "h23",
      }).formatToParts(this.now * 1000);
      const { year, month, day, hour } = Object.fromEntries(parts.map(v => [v.type, v.value]));
      const name = +hour >= 18 ? "Dinner" : +hour >= 12 ? "Lunch" : +hour >= 8 ? "Breakfast" : "";
      this.meal = name ? { key: [year, month, day, name].join("-"), name } : undefined;
    }
    const meal = this.meal?.key !== p.lastMeal ? this.meal : undefined;
    p.nextSnack ??= this.now + 720 + this.random() * 360;
    if (!meal && this.now < p.nextSnack) return false;
    const people = [...this.people.values()];
    const free = (items: unknown[], taken: Set<number | undefined>) => items.map((_, i) => i).filter(i => !taken.has(i));
    const counters = free(this.layout.food, new Set(people.map(o => o.pickup)));
    const chairs = free(this.layout.seats, new Set(people.map(o => o.diningSeat)));
    if (!chairs.length || !counters.length) return false;
    const pickup = this.pick(counters);
    const diningSeat = this.pick(chairs);
    const place = this.layout.seats[diningSeat];
    this.queue(p, meal?.name ?? "Snack break", [
      { go: this.layout.food[pickup] }, { wait: 2, dir: 2 },
      { go: place.at }, { wait: meal ? 45 : 15, pose: "sit", dir: place.dir, eating: meal?.key ?? "snack" },
      { go: p.desk!.seat }, { wait: 8, pose: "sit", dir: 0 },
    ]);
    p.pickup = pickup;
    p.diningSeat = diningSeat;
    return true;
  }

  private bathroomBreak(p: Person): boolean {
    const taken = new Set([...this.people.values()].map(o => o.stall));
    const free = this.layout.stalls.map((_, i) => i).filter(i => !taken.has(i));
    if (!free.length) return false;
    const stall = this.pick(free);
    const inside = this.layout.stalls[stall];
    const front: Point = [inside[0], inside[1] + 1.5];
    this.queue(p, "Bathroom break", [
      { go: front }, { wait: 0.4, dir: 3 }, { go: inside },
      { wait: 10, dir: 3, occupied: true },
      { go: front }, { wash: true },
    ]);
    p.stall = stall;
    return true;
  }

  /** One of the three nearest free spots, so people don't stack up. */
  private near(p: Person, spots: Point[]): Point | null {
    const taken = new Set([...this.people.values()].filter((o) => o !== p && o.spot).map((o) => o.spot));
    const free = spots.filter((s) => !taken.has(s));
    if (!free.length) return null;
    const dist = (s: Point) => Math.hypot(s[0] - (p.x ?? 0), s[1] - (p.y ?? 0));
    return this.pick([...free].sort((a, b) => dist(a) - dist(b)).slice(0, 3));
  }

  private queue(p: Person, act: string, steps: Step[]): void {
    this.halt(p);
    // Replacing a plan (including an urgent task) releases both reservations.
    p.gathering = false;
    p.effect = undefined;
    p.diningSeat = p.pickup = undefined;
    p.eating = false;
    p.stall = p.sink = undefined;
    p.washing = false;
    const manager = this.extras.get(MANAGER_ID);
    const front = this.layout.reception?.front;
    if (p.checkIn && (p.st === "leaving" || !manager || !front)) p.checkIn = false;
    if (p.checkIn) {
      // Newcomers stop at reception first.
      const i = [...this.people.values()].filter((o) => o.checkIn).indexOf(p);
      steps = [{ go: front![Math.max(0, i) % front!.length] }, { wait: CHECK_IN, dir: 3, checkIn: true }, ...steps];
    } else if (p.rushUntil > this.now && steps.some((s) => "go" in s)) {
      // "!" — then hurry back.
      const first = steps.findIndex((s) => "go" in s);
      steps = [{ wait: 0.7, icon: "alert" }, ...steps.map((s, i) => (i === first ? { ...s, rush: true } : s))];
    }
    p.q = steps;
    p.until = 0;
    p.act = act;
    p.icon = null;
    p.mug = false;
    p.spot = null;
    if (p.pose !== "walk") p.pose = "stand";
    this.dirty.add(p);
    this.next(p);
  }

  private next(p: Person): void {
    p.conversation = undefined;
    if (p.effect === "pose" || p.effect === "slice") {
      p.gathering = false;
      p.act = "At their desk";
    }
    p.effect = undefined;
    if (p.washing) {
      p.sink = undefined;
      p.act = "At their desk";
    }
    if (p.eating) {
      p.eating = false;
      p.diningSeat = undefined;
      p.act = "At their desk";
    }
    p.occupied = p.washing = false;
    const step = p.q.shift();
    if (!step) {
      p.until = FOREVER;
      if (p.kind === "manager") return this.managerIdle(p, false);
      if (p.kind === "owner") return this.seatOwner();
      if (p.st === "idle" && p.kind === "agent") {
        p.spot = null;
        this.idle(p, false);
      }
      return;
    }
    if ("gather" in step) {
      this.gather(p, step.gather);
      return this.next(p);
    }
    if ("wash" in step) {
      const busy = new Set([...this.people.values()].map(o => o.sink));
      const sink = this.layout.sinks.findIndex((_, i) => !busy.has(i));
      if (sink < 0) {
        p.q.unshift({ wait: 0.5 }, step);
        return this.next(p);
      }
      this.queue(p, "Washing hands", [
        { go: this.layout.sinks[sink] }, { wait: 3, dir: 3, washing: true },
        { go: p.desk!.seat }, { wait: 8, pose: "sit", dir: 0 },
      ]);
      p.sink = sink;
      return;
    }
    if ("repaired" in step) {
      const site = this.monitors.find(m => m.id === step.repaired);
      if (site?.state === "repairing") {
        site.state = "up";
        this.monitorsChanged = true;
      }
      this.repairing = null;
      return this.behave(p);
    }
    if ("end" in step && p.kind !== "agent") {
      this.extras.delete(p.id);
      this.dirty.delete(p);
      this.gone.push(p.id);
      return;
    }
    if ("end" in step) {
      this.removePerson(p);
      return;
    }
    this.dirty.add(p);
    if ("go" in step) {
      if (p.interviewRoom && p.pose === "sit") p.interviewRoom = undefined;
      if (Math.hypot(step.go[0] - p.x!, step.go[1] - p.y!) < 0.05) return this.next(p);
      p.path = step.raw ? [[p.x!, p.y!], step.go] : this.route(p.x!, p.y!, ...step.go);
      p.t0 = this.now;
      p.pose = "walk";
      p.pace = step.rush ? RUSH : 1;
      p.icon = step.rush ? "alert" : p.st === "waiting" ? "bang" : p.st === "blocked" ? "ask" : null;
      if (step.mug) p.mug = true;
      if (step.carry != null) p.carry = step.carry;
      p.until = this.now + pathLength(p.path) / (this.speed * p.pace);
    } else {
      if (p.id === "@ops" && step.pose === "sit") p.act = "Monitoring sites";
      if (step.eating) {
        p.pickup = undefined;
        p.eating = true;
        if (step.eating !== "snack") p.lastMeal = step.eating;
        p.nextSnack = this.now + 720 + this.random() * 360;
      }
      p.effect = step.effect;
      p.occupied = step.occupied;
      p.washing = step.washing;
      p.pose = step.pose ?? "stand";
      p.dir = step.dir ?? p.dir;
      p.icon = step.icon ?? null;
      p.pace = 1;
      if (p.pose !== "stand") p.mug = false;
      if (step.carry != null) p.carry = step.carry;
      p.until = this.now + step.wait;
      // Only the second arrival scores, and only while the first is still here.
      if (step.conversation) {
        p.conversation = step.conversation;
        const other = this.people.get(step.conversation.first ?? "");
        if (!other) step.conversation.first = p.id;
        else if (other.conversation === p.conversation && other.until > this.now &&
                 other.st === "idle" && p.st === "idle") {
          const delta = this.random() < conversationPercent(p.traits, other.traits) / 100 ? 1 : -1;
          this.conversations.push({ participants: [p.id, other.id], delta });
          const score = Math.max(-10, Math.min(10, (p.relationships?.[other.id] ?? 0) + delta));
          p.relationships = { ...p.relationships, [other.id]: score };
          other.relationships = { ...other.relationships, [p.id]: score };
          other.until = p.until;
          this.dirty.add(other);
        }
      }
      if (step.say) this.speak(p, step.say);
      else if (step.talk && this.random() < 0.8) this.speak(p, this.line(p, p.st === "working" ? "work" : "chat"));
      if (step.give) {
        // They take it, hold it a moment (a heart for the thought) and put it down.
        const to = this.extras.get(step.give) ?? this.people.get(step.give);
        if (to) {
          to.carry = true;
          to.dropAt = this.now + 5;
          to.flash = { icon: "heart", until: this.now + 3 };
          this.dirty.add(to);
        }
      }
      if (step.checkIn) {
        p.checkIn = false;
        const manager = this.extras.get(MANAGER_ID);
        if (manager && !manager.path) {
          manager.dir = 1;
          this.dirty.add(manager);
          this.speak(manager, this.pick(CHECK_INS).replace("{name}", p.name), 2.5);
        }
      }
    }
  }

  private where(p: { path: Point[] | null; x: number | null; y: number | null; t0: number; pace?: number }): Point {
    if (!p.path) return [p.x!, p.y!];
    let d = (this.now - p.t0) * this.speed * (p.pace ?? 1);
    for (let i = 1; i < p.path.length; i++) {
      const [x0, y0] = p.path[i - 1];
      const [x1, y1] = p.path[i];
      const len = Math.hypot(x1 - x0, y1 - y0);
      if (d < len) return [x0 + ((x1 - x0) * d) / len, y0 + ((y1 - y0) * d) / len];
      d -= len;
    }
    return p.path.at(-1)!;
  }

  private halt(p: Person): void {
    if (p.path) {
      [p.x, p.y] = this.where(p);
      p.path = null;
    }
  }

  private haltCat(c: Cat): void {
    if (c.path) {
      [c.x, c.y] = this.where(c);
      c.path = null;
    }
  }

  /** Something on brand for their persona to say. Chat mixes in their personality. */
  private line(p: Person, kind: "work" | "chat" | "done" | "stuck"): string {
    const lines = kind === "chat" ? [...p.persona.chat, ...p.lines] : p.persona[kind];
    return this.pick(lines.length ? lines : p.persona.work) ?? "…";
  }

  private speak(p: Person, text: string, seconds = 4): void {
    p.say = text;
    p.sayT = this.now + seconds;
    p.spoke = this.now;
    this.dirty.add(p);
  }

  private gain(p: Person, xp: number): void {
    const before = levelFor(p.xp);
    p.xp += xp;
    this.environment.xp += xp;
    this.environmentChanged = true;
    for (const perk of UPGRADES) {
      if (this.environment.xp >= perk.xp && this.environment.xp - xp < perk.xp)
        this.post("level", p, `Office unlocked the ${perk.name.toLowerCase()}!`, true);
    }
    this.dirty.add(p);
    const after = levelFor(p.xp);
    if (after > before) {
      const perks = PERKS.filter((k) => k.level > before && k.level <= after).map((k) => k.name);
      const earned = perks.length ? ` and earned ${perks.join(" and ")}` : "";
      this.post("level", p, `${p.name} reached level ${after}${earned}`, perks.length > 0);
      p.flash = { icon: "star", until: this.now + 4 };
      if (p.st !== "leaving" && p.st !== "paused") this.speak(p, `Level ${after}!`, 4);
    }
  }

  private pick<T>(list: readonly T[]): T {
    return list[Math.floor(this.random() * list.length)];
  }

  // ─── Feed and board ────────────────────────────────────────────────────────

  private post(type: FeedType, who: Person | null, text: string, big = false): void {
    const item: FeedItem = { id: ++this.feedId, at: this.now, type, text, ...(who ? { who: who.id } : {}), ...(big ? { big } : {}) };
    this.feed.unshift(item);
    if (this.feed.length > FEED_LIMIT) this.feed.length = FEED_LIMIT;
    this.news.unshift(item);
  }

  private trackTask(task: TaskRef, column: 0 | 1 | 2 | null, agent: string): void {
    const known = this.tasks.get(task.id);
    if (column === null && !known) return;
    const next: TaskInfo = { title: task.title, column: column ?? known!.column, agent };
    if (known && known.column === next.column && known.agent === agent) return;
    this.tasks.delete(task.id); // re-insert so the newest are last
    this.tasks.set(task.id, next);
    if (this.tasks.size > MAX_TASKS) this.tasks.delete(this.tasks.keys().next().value!);
    this.boardChanged = true;
  }

  private boardView(): Board {
    const cols: Board = [[], [], []];
    for (const t of this.tasks.values()) cols[t.column].push(t.agent);
    return cols.map((c) => c.slice(-9)) as Board;
  }

  // ─── Views ─────────────────────────────────────────────────────────────────

  private view(p: Person): PersonView {
    const tie = Object.entries(p.ties).filter(([id]) => this.people.has(id)).sort((a, b) => b[1] - a[1])[0];
    const flash = p.flash && p.flash.until > this.now ? p.flash.icon : null;
    return {
      ...(p.kind !== "agent" ? { kind: p.kind } : {}),
      ...(p.pace !== 1 ? { pace: p.pace } : {}),
      ...(p.occupied ? { occupiedStall: p.stall } : p.stall != null ? { stallDoor: p.stall } : {}),
      ...(p.eating ? { eating: true } : {}),
      ...(p.washing ? { washing: true } : {}),
      ...(p.visitor ? { visitor: p.visitor } : {}),
      ...(p.effect ? { effect: p.effect } : {}),
      ...(p.cleaning ? { cleaning: p.cleaning } : {}),
      ...(p.carry ? { carry: true } : {}),
      ...(p.kind === "agent" || p.kind === "manager" ? { persona: p.persona.label } : {}),
      deskStyle: p.deskStyle, defaultDesk: isDeskStyle(p.persona.id) ? p.persona.id : "generalist",
      nameLocked: p.nameLocked, gender: p.gender, temporary: p.temporary,
      id: p.id, name: p.name, source: p.source, role: p.role, team: p.team || p.source, look: p.look, traits: p.traits,
      x: p.x ?? 0, y: p.y ?? 0, path: p.path, t0: p.t0, dir: p.dir, pose: p.pose, icon: flash ?? p.icon, mug: p.mug,
      seat: p.desk?.seat ?? null, st: p.st, act: p.act, tool: p.tool, task: p.task, ask: p.ask, error: p.error,
      say: p.say, sayT: p.sayT, level: levelFor(p.xp), xp: p.xp, done: p.done, ok: p.ok, bad: p.bad,
      relationships: p.relationships, spent: p.spent, budget: p.budget, since: p.since, url: p.url, tie: tie ? { id: tie[0], n: tie[1] } : null,
    };
  }

  private catView(c: Cat): CatView {
    return { id: c.id, kind: c.kind, x: c.x, y: c.y, path: c.path, t0: c.t0, dir: c.dir, nap: c.nap };
  }

  private flush(): void {
    if (!this.environmentChanged && !this.monitorsChanged && !this.dirty.size && !this.gone.length && !this.news.length && !this.layoutChanged && !this.boardChanged && !this.companyChanged) return;
    const patch: PatchMessage = { t: "patch", now: this.now };
    if (this.environmentChanged) patch.environment = structuredClone(this.environment);
    this.environmentChanged = false;
    if (this.monitorsChanged) patch.monitors = this.monitors;
    this.monitorsChanged = false;
    if (this.layoutChanged) patch.layout = layoutView(this.layout);
    if (this.dirty.size) {
      const people: PersonView[] = [];
      const cats: CatView[] = [];
      for (const d of this.dirty) {
        if ("look" in d) people.push(this.view(d));
        else cats.push(this.catView(d));
      }
      if (people.length) patch.people = people;
      if (cats.length) patch.cats = cats;
    }
    if (this.conversations.length) {
      patch.conversations = this.conversations;
      this.conversations = [];
    }
    if (this.gone.length) patch.gone = this.gone;
    if (this.news.length) {
      patch.feed = this.news;
      patch.totals = this.totals;
    }
    if (this.changedWork.size) {
      patch.work = [...this.changedWork.values()];
      this.changedWork.clear();
    }
    if (this.boardChanged) patch.board = this.boardView();
    if (this.companyChanged) patch.company = { name: this.name };
    this.dirty = new Set();
    this.gone = [];
    this.news = [];
    this.layoutChanged = this.boardChanged = this.companyChanged = false;
    for (const listener of this.listeners) listener(patch);
  }
}

function pathLength(path: Point[]): number {
  let len = 0;
  for (let i = 1; i < path.length; i++) len += Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]);
  return len;
}
