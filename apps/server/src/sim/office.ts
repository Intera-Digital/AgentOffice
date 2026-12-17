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
  CatView,
  FeedItem,
  FeedType,
  Icon,
  InitMessage,
  Look,
  PatchMessage,
  PersonStatus,
  PersonView,
  Point,
  Pose,
  StatusEvent,
  TaskRef,
  Totals,
} from "@agent-office/protocol";
import { levelFor, PERKS, PROTOCOL_VERSION, XP } from "@agent-office/protocol";
import type { Activity } from "../appearance/personality.ts";
import { buildLayout, layoutView, POD_SIZE, type Desk, type Layout, type PodInput } from "./layout.ts";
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
  name: string;
  source: string;
  role: string;
  team: string;
  lead: boolean;
  boss: string | null;
  look: Look;
  traits: string[];
  likes: Record<Activity, number>;
  lines: string[];
  url: string | null;
}

/** Long-lived record kept between visits and restarts. */
export interface Record_ {
  xp: number;
  done: number;
  ok: number;
  bad: number;
  ties: Record<string, number>;
  since: number;
}

export interface SavedState {
  version: 1;
  records: Record<string, Record_>;
  pods: Record<string, { order: number; slots: Array<string | null> }>;
  feed: FeedItem[];
  totals: Totals;
}

type Step =
  | { go: Point; raw?: boolean; mug?: boolean }
  | { wait: number; pose?: Pose; dir?: number; icon?: Icon; talk?: boolean }
  | { end: true };

interface Person extends Profile, Record_ {
  id: string;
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
}

interface Cat {
  id: string;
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
  cats: boolean;
  saved?: SavedState | null;
  random?: () => number;
}

export class Office {
  name: string;
  timezone: string;
  speed: number;
  catsEnabled: boolean;
  now = Date.now() / 1000;

  private readonly random: () => number;
  private readonly people = new Map<string, Person>();
  private readonly records: Record<string, Record_>;
  private pods: SavedState["pods"];
  private feed: FeedItem[];
  private feedId: number;
  private totals: Totals;
  private tasks = new Map<string, TaskInfo>();
  private cats: Cat[] = [];
  private layout!: Layout;
  private route!: Router;
  private shape = "";
  private started = false;
  private approvalLine = "";

  // Pending patch.
  private dirty = new Set<Person | Cat>();
  private gone: string[] = [];
  private news: FeedItem[] = [];
  private layoutChanged = false;
  private boardChanged = false;
  private companyChanged = false;
  private listeners = new Set<(patch: PatchMessage) => void>();

  constructor(options: OfficeOptions) {
    this.name = options.name;
    this.timezone = options.timezone;
    this.speed = options.speed;
    this.catsEnabled = options.cats;
    this.random = options.random ?? Math.random;
    const saved = options.saved;
    this.records = saved?.records ?? {};
    this.pods = saved?.pods ?? {};
    this.feed = saved?.feed ?? [];
    this.feedId = this.feed[0]?.id ?? 0;
    this.totals = saved?.totals ?? { runs: 0, failed: 0, done: 0 };
    this.rebuild();
  }

  // ─── Public API ────────────────────────────────────────────────────────────

  has(id: string): boolean {
    const p = this.people.get(id);
    return !!p && p.st !== "leaving";
  }

  ids(): string[] {
    return [...this.people.keys()];
  }

  setOffice(options: { name: string; timezone: string; speed: number; cats: boolean }): void {
    if (options.name !== this.name) this.companyChanged = true;
    this.name = options.name;
    this.timezone = options.timezone;
    this.speed = options.speed;
    if (options.cats !== this.catsEnabled) {
      this.catsEnabled = options.cats;
      this.rebuild();
    }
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
        xp: rec?.xp ?? 0,
        done: rec?.done ?? 0,
        ok: rec?.ok ?? 0,
        bad: rec?.bad ?? 0,
        ties: rec?.ties ?? {},
        since: rec?.since ?? this.now,
        x: null, y: null, path: null, t0: 0, dir: 0, pose: "stand", icon: null, mug: false,
        q: [], until: 0, spot: null, desk: null,
        st: "idle", act: "", task: null, tool: null, ask: null, error: null, spent: 0, budget: 0, activity: null,
        say: null, sayT: 0, spoke: 0, flash: null, recentlyDone: new Set(), workSec: 0,
      };
      this.people.set(id, p);
      if (this.started) this.post("hired", p, rec ? `${p.name} is back` : `${p.name} joined`);
      reseat = true;
    } else {
      if (p.st === "leaving") {
        p.st = "idle";
        reseat = true;
      }
      if (p.team !== profile.team || p.lead !== profile.lead) reseat = true;
      if (JSON.stringify([p.name, p.look, p.traits, p.role, p.url, p.boss]) !==
          JSON.stringify([profile.name, profile.look, profile.traits, profile.role, profile.url, profile.boss])) {
        this.dirty.add(p);
      }
      Object.assign(p, profile);
    }
    if (reseat) this.rebuild();
  }

  /** The agent leaves: walks to the lift and disappears. */
  dismiss(id: string): void {
    const p = this.people.get(id);
    if (!p || p.st === "leaving") return;
    p.st = "leaving";
    p.desk = null;
    this.post("left", p, `${p.name} left`);
    this.rebuild();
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
    if (typeof ev.spent === "number") p.spent = ev.spent;
    if (typeof ev.budget === "number") p.budget = ev.budget;
    if (task) this.trackTask(task, next === "working" || next === "blocked" || next === "waiting" ? 1 : null, id);

    if (prev !== next) {
      // Leaving "working" closes a run.
      if (prev === "working") {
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
      p.st = next;
      const title = task ? `“${clip(task.title, 60)}”` : "";
      if (next === "working") this.post("started", p, `${p.name} started ${title || "a run"}`);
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
  }

  say(id: string, text: string): void {
    const p = this.people.get(id);
    if (!p || p.st === "leaving" || this.now - p.spoke < 4) return;
    this.speak(p, clip(text, 90), 6);
  }

  taskDone(id: string, task: TaskRef): void {
    const p = this.people.get(id);
    this.totals.done++;
    this.trackTask({ id: String(task.id), title: clip(task.title, 90) }, 2, id);
    if (p) {
      const again = p.recentlyDone.has(String(task.id));
      p.done++;
      p.recentlyDone.add(String(task.id));
      if (p.recentlyDone.size > 20) p.recentlyDone.delete(p.recentlyDone.values().next().value!);
      if (!again) this.gain(p, XP.task); // a connector repeating itself earns nothing
      p.flash = { icon: "star", until: this.now + 3 };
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
    if (from.st === "idle" && to.desk) {
      this.queue(from, `Handing over to ${to.name}`, [{ go: to.desk.side }, { wait: 4, dir: 3, icon: "note" }]);
    }
  }

  on(listener: (patch: PatchMessage) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  init(sources: InitMessage["sources"] = []): InitMessage {
    return {
      t: "init",
      protocol: PROTOCOL_VERSION,
      now: this.now,
      speed: this.speed,
      tz: this.timezone,
      company: { name: this.name },
      layout: layoutView(this.layout),
      totals: this.totals,
      people: [...this.people.values()].map((p) => this.view(p)),
      cats: this.cats.map((c) => this.catView(c)),
      feed: this.feed.slice(0, 80),
      board: this.boardView(),
      sources,
    };
  }

  /** Advance time: finish walks, start the next thing, move cats, then flush. */
  tick(now: number): void {
    const dt = this.started ? Math.min(Math.max(0, now - this.now), 5) : 0; // cap: a stalled process shouldn't pay out
    this.now = now;
    this.started = true;
    for (const p of [...this.people.values()]) {
      // Time spent working earns XP by the minute.
      if (p.st === "working") {
        p.workSec += dt;
        if (p.workSec >= 60) {
          const minutes = Math.floor(p.workSec / 60);
          p.workSec -= minutes * 60;
          this.gain(p, minutes * XP.minute);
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
    for (const cat of this.cats) {
      if (cat.until > now) continue;
      this.dirty.add(cat);
      if (cat.path) {
        [cat.x, cat.y] = cat.path.at(-1)!;
        cat.path = null;
        cat.nap = true;
        cat.until = now + 10 + this.random() * 40;
        continue;
      }
      const L = this.layout;
      const target: Point = this.random() < 0.3 ? L.cat : [1.5 + this.random() * (L.W - 2.5), 1.5 + this.random() * (L.D - 2.5)];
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
      records[p.id] = { xp: p.xp, done: p.done, ok: p.ok, bad: p.bad, ties: p.ties, since: p.since };
    }
    return { version: 1, records, pods: this.pods, feed: this.feed, totals: this.totals };
  }

  // ─── Seating ───────────────────────────────────────────────────────────────

  /** Regroup desks by team, rebuild the floor plan if it changed, and reseat people. */
  private rebuild(): void {
    const present = [...this.people.values()].filter((p) => p.st !== "leaving");
    const teams = new Map<string, Person[]>();
    for (const p of present) {
      const team = p.team || p.source;
      (teams.get(team) ?? teams.set(team, []).get(team)!).push(p);
    }

    const pods: SavedState["pods"] = {};
    let nextOrder = Math.max(0, ...Object.values(this.pods).map((p) => p.order + 1));
    for (const [team, members] of teams) {
      const ids = new Set(members.map((m) => m.id));
      // Keep everyone at their old desk; free desks stay empty so nobody shuffles.
      const slots = (this.pods[team]?.slots ?? []).map((s) => (s && ids.has(s) ? s : null));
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
    // Remember empty teams' order so they come back to the same place.
    for (const [team, pod] of Object.entries(this.pods)) if (!pods[team]) pods[team] = { order: pod.order, slots: [] };
    this.pods = pods;

    const inputs: PodInput[] = [];
    for (const [team, { slots }] of Object.entries(pods).sort((a, b) => a[1].order - b[1].order)) {
      if (!slots.length) continue;
      for (let i = 0; i < slots.length; i += POD_SIZE) {
        inputs.push({ key: team + (i ? `:${i}` : ""), name: i ? `${team} (${i / POD_SIZE + 1})` : team, slots: slots.slice(i, i + POD_SIZE) });
      }
    }

    const layout = buildLayout(inputs);
    const shape = JSON.stringify([layout.W, layout.D, layout.items, layout.pods]);
    const changed = shape !== this.shape;
    if (changed) this.layoutChanged = true;
    this.shape = shape;
    this.layout = layout;
    this.route = makeRouter(layout);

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
      } else if (moved || changed) {
        this.behave(p, true);
      }
    }

    const catCount = this.catsEnabled && this.people.size ? Math.min(6, 1 + Math.floor(this.people.size / 25)) : 0;
    while (this.cats.length < catCount) {
      this.cats.push({ id: "cat" + this.cats.length, x: layout.cat[0], y: layout.cat[1], path: null, t0: 0, dir: 0, nap: true, until: 0 });
    }
    this.cats.length = catCount;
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

  // ─── Behaviour ─────────────────────────────────────────────────────────────

  private activityText(p: Person): string {
    if (p.st === "working") return p.activity || p.task?.title || "Working";
    return p.act;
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
    if (!seat) return;
    const sit = (extra: Partial<Extract<Step, { wait: number }>> = {}): Step[] => [{ go: seat }, { wait: FOREVER, pose: "sit", dir: 0, ...extra }];

    switch (p.st) {
      case "working":
        this.queue(p, this.activityText(p), sit({ pose: "type" }));
        if (!resume && this.random() < 0.3) this.speak(p, this.pick(p.lines));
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
        const visit: Step[] = boss?.desk && !resume ? [{ go: boss.desk.side }, { wait: 12, dir: 3, icon: "ask" }] : [];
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

    const likes = Object.entries(p.likes) as Array<[Activity, number]>;
    let roll = this.random() * likes.reduce((sum, [, w]) => sum + w, 0);
    let choice: Activity = "desk";
    for (const [k, w] of likes) {
      if ((roll -= w) <= 0) {
        choice = k;
        break;
      }
    }
    const places: Partial<Record<Activity, Point[]>> = { coffee: S.coffee, window: S.window, board: S.board, read: S.shelf, nap: S.sofa };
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
          ...(sofa ? [{ go: [1.6, sofa[1]] as Point }, { go: sofa, raw: true }, { wait: between(14, 30), pose: (nap ? "nap" : "sofa") as Pose, dir: 0, icon: (nap ? "zzz" : "book") as Icon }] : []),
        ];
        this.queue(p, nap ? "Having a nap" : "Reading", steps);
        p.spot = sofa || spot;
        return;
      }
      case "chat": {
        const others = [...this.people.values()].filter((o) => o !== p && o.desk && o.st !== "paused" && o.st !== "leaving");
        if (!others.length) return this.queue(p, "At their desk", atDesk);
        const friend = this.pick(others);
        act = `Chatting to ${friend.name}`;
        steps = [{ go: friend.desk!.side }, { wait: between(5, 9), dir: 3, icon: "dots", talk: true }];
        break;
      }
      case "cat":
        if (this.cats.length) {
          const cat = this.pick(this.cats);
          this.haltCat(cat);
          cat.until = this.now + 16;
          cat.nap = false;
          this.dirty.add(cat);
          act = "Fussing the cat";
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
    const step = p.q.shift();
    if (!step) {
      p.until = FOREVER;
      if (p.st === "idle") {
        p.spot = null;
        this.idle(p, false);
      }
      return;
    }
    if ("end" in step) {
      this.people.delete(p.id);
      this.dirty.delete(p);
      this.gone.push(p.id);
      this.records[p.id] = { xp: p.xp, done: p.done, ok: p.ok, bad: p.bad, ties: p.ties, since: p.since };
      return;
    }
    this.dirty.add(p);
    if ("go" in step) {
      if (Math.hypot(step.go[0] - p.x!, step.go[1] - p.y!) < 0.05) return this.next(p);
      p.path = step.raw ? [[p.x!, p.y!], step.go] : this.route(p.x!, p.y!, ...step.go);
      p.t0 = this.now;
      p.pose = "walk";
      p.icon = p.st === "waiting" ? "bang" : p.st === "blocked" ? "ask" : null;
      if (step.mug) p.mug = true;
      p.until = this.now + pathLength(p.path) / this.speed;
    } else {
      p.pose = step.pose ?? "stand";
      p.dir = step.dir ?? p.dir;
      p.icon = step.icon ?? null;
      if (p.pose !== "stand") p.mug = false;
      p.until = this.now + step.wait;
      if (step.talk && this.random() < 0.8) this.speak(p, this.pick(p.lines));
    }
  }

  private where(p: { path: Point[] | null; x: number | null; y: number | null; t0: number }): Point {
    if (!p.path) return [p.x!, p.y!];
    let d = (this.now - p.t0) * this.speed;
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

  private speak(p: Person, text: string, seconds = 4): void {
    p.say = text;
    p.sayT = this.now + seconds;
    p.spoke = this.now;
    this.dirty.add(p);
  }

  private gain(p: Person, xp: number): void {
    const before = levelFor(p.xp);
    p.xp += xp;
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
      id: p.id, name: p.name, source: p.source, role: p.role, team: p.team || p.source, look: p.look, traits: p.traits,
      x: p.x ?? 0, y: p.y ?? 0, path: p.path, t0: p.t0, dir: p.dir, pose: p.pose, icon: flash ?? p.icon, mug: p.mug,
      seat: p.desk?.seat ?? null, st: p.st, act: p.act, tool: p.tool, task: p.task, ask: p.ask, error: p.error,
      say: p.say, sayT: p.sayT, level: levelFor(p.xp), xp: p.xp, done: p.done, ok: p.ok, bad: p.bad,
      spent: p.spent, budget: p.budget, since: p.since, url: p.url, tie: tie ? { id: tie[0], n: tie[1] } : null,
    };
  }

  private catView(c: Cat): CatView {
    return { id: c.id, x: c.x, y: c.y, path: c.path, t0: c.t0, dir: c.dir, nap: c.nap };
  }

  private flush(): void {
    if (!this.dirty.size && !this.gone.length && !this.news.length && !this.layoutChanged && !this.boardChanged && !this.companyChanged) return;
    const patch: PatchMessage = { t: "patch", now: this.now };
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
    if (this.gone.length) patch.gone = this.gone;
    if (this.news.length) {
      patch.feed = this.news;
      patch.totals = this.totals;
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
