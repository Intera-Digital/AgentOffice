/**
 * The client's copy of the office, kept in step with the server. Positions
 * are interpolated locally from each walker's path and start time, so the
 * server only has to send a message when someone starts something new.
 */
import type {
  Board,
  CatView,
  FeedItem,
  InitMessage,
  LayoutView,
  PatchMessage,
  PersonView,
  Point,
  SourceView,
  Totals,
} from "@agent-office/protocol";
import { UPGRADES } from "@agent-office/protocol";
import { clearPeopleCache } from "./gfx/characters.ts";
import { clamp } from "./gfx/iso.ts";

/** Render-time fields the renderer fills in each frame. */
interface Moving {
  /** Is it walking right now? */
  go?: boolean;
  /** Facing while walking. */
  vd?: number;
  px?: number;
  py?: number;
  vis?: boolean;
}

export type Person = PersonView & Moving & { seed?: number };
export type Cat = CatView & Moving;

export interface WorldEvents {
  /** The floor plan changed (or arrived). */
  layout?: (layout: LayoutView, first: boolean) => void;
  /** Something worth celebrating happened to someone. */
  celebrate?: (person: Person, sparks: number) => void;
  /** People, feed or counts changed: the side panel should refresh. */
  changed?: () => void;
}

export class World {
  people = new Map<string, Person>();
  chatResults = new Map<string, { delta: 1 | -1; start: number; partner: string }>();
  cats = new Map<string, Cat>();
  monitors: NonNullable<InitMessage["monitors"]> = [];
  environment?: InitMessage["environment"];
  layout: LayoutView | null = null;
  feed: FeedItem[] = [];
  board: Board = [[], [], []];
  totals: Totals = { runs: 0, failed: 0, done: 0 };
  sources: SourceView[] = [];
  company = "Office";
  timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  speed = 1.9;
  /** Server clock minus ours, in seconds. */
  private skew = 0;

  private readonly events: WorldEvents;

  constructor(events: WorldEvents = {}) {
    this.events = events;
  }

  /** Current server time in seconds. */
  now(): number {
    return Date.now() / 1000 + this.skew;
  }

  init(m: InitMessage): void {
    this.skew = m.now - Date.now() / 1000;
    this.speed = m.speed;
    this.timezone = m.tz;
    this.company = m.company.name;
    this.totals = m.totals;
    this.feed = m.feed;
    this.board = m.board;
    this.sources = m.sources;
    this.monitors = m.monitors ?? [];
    this.people.clear();
    this.chatResults.clear();
    this.cats.clear();
    clearPeopleCache();
    for (const p of m.people) this.people.set(p.id, p);
    for (const c of m.cats) this.cats.set(c.id, c);
    const first = !this.layout;
    this.environment = m.environment;
    this.layout = m.layout;
    this.events.layout?.(m.layout, first);
    this.events.changed?.();
  }

  patch(m: PatchMessage): void {
    // Drift towards the server clock slowly so walkers don't jump.
    this.skew += clamp(m.now - Date.now() / 1000 - this.skew, -0.05, 0.05);
    if (m.monitors) this.monitors = m.monitors;
    if (m.environment) {
      const old = this.environment;
      this.environment = m.environment;
      const changed = !old || JSON.stringify(old.design) !== JSON.stringify(m.environment.design) ||
        UPGRADES.some(u => old.xp < u.xp && m.environment!.xp >= u.xp);
      if (changed && this.layout && !m.layout) this.events.layout?.(this.layout, false);
    }
    if (m.layout) {
      this.layout = m.layout;
      this.events.layout?.(m.layout, false);
    }
    for (const p of m.people ?? []) {
      const old = this.people.get(p.id);
      if (old && JSON.stringify(old.look) !== JSON.stringify(p.look)) clearPeopleCache();
      this.people.set(p.id, p);
    }
    for (const c of m.cats ?? []) this.cats.set(c.id, c);
    for (const { participants: [a, b], delta } of m.conversations ?? []) {
      this.chatResults.set(a, { delta, start: m.now, partner: b });
      this.chatResults.set(b, { delta, start: m.now, partner: a });
    }
    for (const id of m.gone ?? []) {
      this.people.delete(id);
      this.chatResults.delete(id);
    }
    if (m.board) this.board = m.board;
    if (m.totals) this.totals = m.totals;
    if (m.company) this.company = m.company.name;
    if (m.feed) {
      this.feed = [...m.feed, ...this.feed].slice(0, 80);
      for (const item of m.feed) {
        const who = item.who ? this.people.get(item.who) : undefined;
        if (who && (item.type === "done" || item.type === "finished" || item.type === "level")) {
          this.events.celebrate?.(who, item.type === "finished" ? 7 : item.type === "level" ? (item.big ? 90 : 50) : 26);
        }
      }
    }
    this.events.changed?.();
  }

  setSources(sources: SourceView[]): void {
    this.sources = sources;
    this.events.changed?.();
  }

  /** Where someone (or a cat) is now, updating facing and walking flags. */
  position(p: Person | Cat): Point {
    if (!p.path) {
      p.vd = p.dir;
      p.go = false;
      return [p.x, p.y];
    }
    let d = Math.max(0, (this.now() - p.t0) * this.speed * ("pace" in p ? p.pace ?? 1 : 1));
    p.go = true;
    for (let i = 1; i < p.path.length; i++) {
      const [x0, y0] = p.path[i - 1];
      const [x1, y1] = p.path[i];
      const dx = x1 - x0;
      const dy = y1 - y0;
      const len = Math.hypot(dx, dy);
      if (len > 0.01) p.vd = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 0 : 2) : dy > 0 ? 1 : 3;
      if (d < len) return [x0 + (dx * d) / len, y0 + (dy * d) / len];
      d -= len;
    }
    p.go = false;
    return p.path.at(-1)!;
  }
}
