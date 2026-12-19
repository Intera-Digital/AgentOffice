import { counter } from "./gfx/kitchen.ts";
import { drawMouse, drawVisitor, drawWindowCleaner } from "./gfx/visitors.ts";
import { drawCleaning } from "./gfx/cleaning.ts";
import { IdleDirector } from "./idle.ts";
import { drawIdle, lean } from "./gfx/idle.ts";
/**
 * Draws the office onto a canvas every frame.
 *
 * The scene is drawn at 1:1 pixel scale into an offscreen buffer the size of
 * the visible area, then scaled up to the screen (crisp pixels). Furniture and
 * people are depth-sorted by their floor footprints. At night a multiply pass
 * darkens everything except lamps, screens and the door.
 */
import { hasPerk, type Icon, type LayoutItem, type LayoutView, type PodView } from "@agent-office/protocol";
import { drawCat, drawDog, drawIcon, personSprite } from "./gfx/characters.ts";
import { buildFloor, chairSprite, deskSprite, deskTopSprite, EMPTY_DESK, footprintFor, furnitureSprite, glassSprite, meetingChairSprite, OFFICE_WALL_H, officeDoorSprite, wallSprite, wcSideSprite, liftRoof, type Floor } from "./gfx/furniture.ts";
import { box, canvas, clamp, ctx2d, faceX, faceY, fillPoly, iso, mix, top, type Sprite } from "./gfx/iso.ts";
import { BULB_COLOURS, BULB_GLOWS, christmasLights, GLOW, lit, MINI_TREE, type Bulb } from "./gfx/lights.ts";
import type { Cat, Person, World } from "./world.ts";

const BOARD = Symbol("board");
const ZOOMS = [0.5, 0.75, 1, 1.5, 2, 3, 4, 5, 6, 8];
const SEATED = new Set(["type", "sit", "sofa", "nap"]);
const FONT = '"Atkinson Hyperlegible", sans-serif';

/** Something with a floor footprint, drawn in depth order. */
interface Drawable {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  px?: number;
  py?: number;
  drawn?: boolean;
  item?: LayoutItem & { sprite?: Sprite | null; chair?: boolean };
  person?: Person;
  cat?: Cat;
  mouseDir?: number;
}

interface Particle {
  kind: "pop" | "smoke" | "pip";
  x: number;
  y: number;
  vx: number;
  vy: number;
  t: number;
  size: number;
  colour: string;
}

/** a is in front of b: b must be drawn first. */
const inFront = (a: Drawable, b: Drawable) => a.x0 >= b.x1 - 0.001 || a.y0 >= b.y1 - 0.001;

export interface RendererOptions {
  onBoard?: () => void;
  onSelect?: (id: string | null) => void;
  onHover?: (id: string | null) => void;
}

export class Renderer {
  selected: string | null = null;
  selectedPod: string | null = null;
  selectedRack: number | null = null;
  hovered: string | null = null;
  showNames = false;
  /** Override the hour (0–24) for the lighting, e.g. to preview night. */
  hourOverride: number | null = null;

  private readonly world: World;
  private readonly screen: HTMLCanvasElement;
  private readonly out: CanvasRenderingContext2D;
  private readonly scene = canvas(1, 1);
  private readonly sc = ctx2d(this.scene);
  private readonly light = canvas(1, 1);
  private readonly lc = ctx2d(this.light);
  private readonly mask = canvas(1, 1);
  private readonly mc = ctx2d(this.mask);
  private readonly reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");

  private floor: Floor | null = null;
  private shaftRoof: Sprite | null = null;
  private size: { W: number; D: number } | null = null;
  private items: Drawable[] = [];
  private bulbs: Bulb[] = [];
  private zoom = 2;
  private camX = 0;
  private camY = 0;
  private dpr = 1;
  private autoFit = true;
  private follow = false;
  private idle = new IdleDirector();
  private anim = 0;
  private lastFrame = 0;
  private particles: Particle[] = [];
  private sparkTimer = 0;
  private daylight = 1;
  private daylightAt = 0;
  private glows = new Map<string, HTMLCanvasElement>();
  private readonly opts: RendererOptions;

  constructor(world: World, screen: HTMLCanvasElement, opts: RendererOptions = {}) {
    this.world = world;
    this.screen = screen;
    this.out = ctx2d(screen);
    this.opts = opts;
    new ResizeObserver(() => this.resize()).observe(screen.parentElement!);
    this.bindPointer();
    this.resize();
    requestAnimationFrame((t) => this.frame(t));
  }

  // ─── Layout and camera ─────────────────────────────────────────────────────

  setLayout(layout: LayoutView, first: boolean): void {
    const resized = !!this.size && (this.size.W !== layout.W || this.size.D !== layout.D);
    this.size = { W: layout.W, D: layout.D };
    if (!layout.pods.some(p => p.key === this.selectedPod)) this.selectedPod = null;
    this.floor = buildFloor(layout, this.world.environment?.design);
    this.shaftRoof = liftRoof(layout);
    this.bulbs = layout.season === "christmas" ? christmasLights(layout) : [];
    this.items = [];
    this.doorOpen.clear();
    const hall = layout.areas?.find(a => a.kind === "hall");
    for (const it of layout.items) {
      const fp = footprintFor(it.k, it.dir, it.len);
      if (!fp) continue; // wall-mounted things are part of the floor image or drawn live
      if (it.k === "desk") {
        this.items.push({ item: it, x0: it.x, y0: it.y, x1: it.x + 0.95, y1: it.y + 1.8 });
        this.items.push({
          item: { k: "desk", x: it.x - 0.7, y: it.y + 0.9, sprite: chairSprite(), chair: true, agent: it.agent },
          x0: it.x - 1.1, x1: it.x - 0.85, y0: it.y + 0.6, y1: it.y + 1.2,
        });
      } else {
        const sprite =
          it.k === "counter" ? counter(it.upgrade!, this.world.environment)
          : it.k === "mchair" ? meetingChairSprite(it.dir)
          : it.k === "glass" ? glassSprite(it.dir, it.len)
          : it.k === "wall" && it.fullHeight && it.dir === 1 && hall && it.y < hall.y
            ? wcSideSprite(it.len)
          : it.k === "wall" ? wallSprite(it.dir, it.len, it.low, it.fullHeight)
          : it.k === "officedoor" ? officeDoorSprite(layout.season === "christmas")
          : furnitureSprite(it.k, it.x, it.y, it.dir);
        const [fx0, fy0, fx1, fy1] = fp;
        this.items.push({ item: { ...it, sprite }, x0: it.x + fx0, y0: it.y + fy0, x1: it.x + fx1, y1: it.y + fy1 });
      }
    }
    for (const d of this.items) {
      const [px, py] = iso(d.item!.x, d.item!.y);
      d.px = Math.round(px);
      d.py = Math.round(py);
    }
    if (first || (this.autoFit && resized)) this.fit();
  }

  private resize(): void {
    const r = this.screen.parentElement!.getBoundingClientRect();
    this.dpr = devicePixelRatio || 1;
    this.screen.width = Math.max(1, Math.round(r.width * this.dpr));
    this.screen.height = Math.max(1, Math.round(r.height * this.dpr));
    this.sizeBuffers();
    if (this.autoFit && this.world.layout) this.fit();
  }

  private sizeBuffers(): void {
    const w = Math.ceil(this.screen.width / this.zoom) + 1;
    const h = Math.ceil(this.screen.height / this.zoom) + 1;
    for (const c of [this.scene, this.light, this.mask]) {
      c.width = w;
      c.height = h;
    }
  }

  private bounds() {
    const { W, D } = this.world.layout ?? { W: 12, D: 10 };
    return { x: -D * 16 - 12, y: -90, w: (W + D) * 16 + 24, h: (W + D) * 8 + 66 + 40 };
  }

  /** Zoom so the whole office fits, and keep fitting as it grows. */
  fit(): void {
    const b = this.bounds();
    this.zoom = [...ZOOMS].reverse().find((z) => b.w * z <= this.screen.width && b.h * z <= this.screen.height) ?? ZOOMS[0];
    this.camX = b.x + b.w / 2;
    this.camY = b.y + b.h / 2;
    this.autoFit = true;
    this.follow = false;
    this.sizeBuffers();
  }

  zoomBy(step: number, at?: { x: number; y: number }): void {
    this.autoFit = false;
    const z = ZOOMS[clamp(ZOOMS.indexOf(this.zoom) + step, 0, ZOOMS.length - 1)];
    const sx = at ? at.x : this.screen.width / 2;
    const sy = at ? at.y : this.screen.height / 2;
    const wx = this.camX + (sx - this.screen.width / 2) / this.zoom;
    const wy = this.camY + (sy - this.screen.height / 2) / this.zoom;
    this.zoom = z;
    this.camX = wx - (sx - this.screen.width / 2) / this.zoom;
    this.camY = wy - (sy - this.screen.height / 2) / this.zoom;
    this.sizeBuffers();
  }

  pan(dx: number, dy: number): void {
    this.autoFit = this.follow = false;
    this.camX += (dx * 60 * this.dpr) / this.zoom;
    this.camY += (dy * 60 * this.dpr) / this.zoom;
  }

  /** Select someone; by default the camera follows them. */
  select(target: string | number | PodView | null, follow = true): void {
    const id = typeof target === "string" ? target : null;
    this.selectedPod = typeof target === "object" ? target?.key ?? null : null;
    this.selectedRack = typeof target === "number" ? target : null;
    this.selected = id;
    if (id && follow) {
      this.follow = true;
      this.autoFit = false;
      if (this.zoom < 3) {
        this.zoom = 3;
        this.sizeBuffers();
      }
    } else if (!id) this.follow = false;
    this.opts.onSelect?.(id);
  }

  private bindPointer(): void {
    const s = this.screen;
    let wheel = 0;
    s.addEventListener("wheel", (e) => {
      e.preventDefault();
      wheel += e.deltaY * (e.ctrlKey ? 4 : 1);
      if (Math.abs(wheel) > 60) {
        this.zoomBy(wheel > 0 ? -1 : 1, { x: e.offsetX * this.dpr, y: e.offsetY * this.dpr });
        wheel = 0;
      }
    }, { passive: false });

    let drag: { x: number; y: number; cx: number; cy: number; moved: boolean } | null = null;
    s.addEventListener("pointerdown", (e) => {
      if (e.button) return;
      drag = { x: e.clientX, y: e.clientY, cx: this.camX, cy: this.camY, moved: false };
      s.setPointerCapture(e.pointerId);
    });
    s.addEventListener("pointermove", (e) => {
      if (drag) {
        const dx = e.clientX - drag.x;
        const dy = e.clientY - drag.y;
        if (!drag.moved && Math.hypot(dx, dy) < 5) return;
        drag.moved = true;
        this.autoFit = this.follow = false;
        const b = this.bounds();
        this.camX = clamp(drag.cx - (dx * this.dpr) / this.zoom, b.x, b.x + b.w);
        this.camY = clamp(drag.cy - (dy * this.dpr) / this.zoom, b.y, b.y + b.h);
        s.style.cursor = "grabbing";
      } else {
        const target = this.pick(e);
        const id = typeof target === "string" ? target : null;
        if (id !== this.hovered) {
          this.hovered = id;
          this.opts.onHover?.(id);
        }
        s.style.cursor = target !== null ? "pointer" : "grab";
      }
    });
    s.addEventListener("pointerup", (e) => {
      const d = drag;
      drag = null;
      s.style.cursor = "grab";
      if (d && !d.moved) {
        const target = this.pick(e);
        if (target === BOARD) this.opts.onBoard?.();
        else this.select(target, false);
      }
    });
    s.addEventListener("pointercancel", () => (drag = null));
    s.addEventListener("pointerleave", () => {
      if (!drag) this.hovered = null;
    });
  }

  /** People, racks and desks in the same projected coordinates as the canvas. */
  private pick(e: PointerEvent): typeof BOARD | string | number | PodView | null {
    const wx = this.camX + (e.offsetX * this.dpr - this.screen.width / 2) / this.zoom;
    const wy = this.camY + (e.offsetY * this.dpr - this.screen.height / 2) / this.zoom;
    let best: Person | null = null;
    let bestDist = 17;
    for (const p of this.world.people.values()) {
      if (p.occupiedStall != null || p.visitor === "window") continue;
      const [x, y] = iso(...this.world.position(p));
      const d = Math.hypot(x - wx, (y - 18 - wy) * 0.75);
      if (d < bestDist) {
        bestDist = d;
        best = p;
      }
    }
    if (best) return best.id;
    let nearest: Drawable | undefined;
    for (const rack of this.items) {
      if (rack.item?.rack == null) continue;
      const dx = wx - rack.px!;
      const dy = wy - rack.py!;
      // Projected silhouette of a 0.75 × 0.8 tile, 40-pixel-tall cabinet.
      if (dx < -12.8 || dx > 12 || dy < Math.abs(dx) / 2 - 40 ||
          dy > Math.min(12 - dx / 2, 12.8 + dx / 2)) continue;
      if (!nearest || rack.py! > nearest.py!) nearest = rack;
    }
    if (nearest) return nearest.item!.rack!;
    for (const desk of this.items) {
      const it = desk.item;
      if (it?.k !== "desk" || it.chair || !it.agent) continue;
      const owner = this.world.people.get(it.agent);
      if (!owner && !it.deskOwner) continue;
      const dx = wx - desk.px!;
      const dy = wy - desk.py!;
      // Project the 0.95 × 1.8 tile desk from the floor to its 14px top.
      const onDesk = dx >= -28.8 && dx <= 15.2 && dy >= Math.abs(dx) / 2 - 14 &&
        dy <= Math.min(15.2 - dx / 2, 28.8 + dx / 2);
      const onMonitor = (y: number) => dx >= (0.5 - y - 0.76) * 16 && dx <= (0.62 - y) * 16 &&
        dy + dx / 2 >= 8 - 31 && dy + dx / 2 <= 9.92 - 18;
      if (!onDesk && !onMonitor(0.5) && !(owner && hasPerk(owner.level, "screen2") && onMonitor(1.02))) continue;
      if (!nearest || desk.py! > nearest.py!) nearest = desk;
    }
    if (nearest) return nearest.item!.agent!;
    for (const it of this.world.layout?.items ?? []) {
      if (it.k !== "board") continue;
      const [left, base] = iso(it.x - 0.1, it.y);
      const dx = wx - left;
      const height = base + dx / 2 - wy;
      if (dx >= 0 && dx <= 3.2 * 16 && height >= 26 && height <= 60) return BOARD;
    }
    // Invert iso() only after testing the objects standing on the rug.
    const x = wy / 16 + wx / 32;
    const y = wy / 16 - wx / 32;
    return this.world.layout?.pods.find(p => x >= p.x && x <= p.x + p.w && y >= p.y && y <= p.y + p.h) ?? null;
  }

  // ─── Effects ───────────────────────────────────────────────────────────────

  celebrate(p: Person, sparks: number): void {
    if (this.reduceMotion.matches) return;
    const [x, y] = iso(...this.world.position(p));
    const colours = ["#ffd35a", "#fff", "#63b374", "#e08a2e", "#8c6bb1"];
    for (let i = 0; i < sparks && this.particles.length < 600; i++) {
      this.particles.push({
        kind: "pop", x, y: y - 34, vx: (Math.random() - 0.5) * 60, vy: -20 - Math.random() * 45,
        t: 0.7 + Math.random() * 0.8, size: 2, colour: colours[(Math.random() * 5) | 0],
      });
    }
  }

  private hourNow(): number {
    const [h, m] = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: this.world.timezone })
      .format(this.world.now() * 1000).split(":").map(Number);
    return h + m / 60;
  }

  /** 1 in daylight, 0 at night, in between at dawn and dusk. Sunrise moves with the seasons. */
  private daylightNow(): number {
    if (performance.now() - this.daylightAt > 5000 || !this.daylightAt) {
      this.daylightAt = performance.now();
      const hour = this.hourOverride ?? this.hourNow();
      const season = Math.cos(((new Date(this.world.now() * 1000).getMonth() + 0.5) / 12) * 2 * Math.PI);
      const sunrise = 6.4 + 1.7 * season;
      const sunset = 18.7 - 2.7 * season;
      this.daylight = clamp(Math.min((hour - sunrise + 0.7) / 1.4, (sunset + 0.7 - hour) / 1.4), 0, 1);
    }
    return this.daylight;
  }

  resetDaylight(): void {
    this.daylightAt = 0;
  }

  private glow(rgb: string, r: number): HTMLCanvasElement {
    const key = rgb + r;
    let g = this.glows.get(key);
    if (g) return g;
    g = canvas(r * 2, r * 1.5);
    const c = ctx2d(g);
    for (let i = 4; i > 0; i--) {
      c.fillStyle = `rgba(${rgb},.2)`;
      c.beginPath();
      c.ellipse(r, r * 0.75, (r * i) / 4, (r * i) / 5.6, 0, 0, 7);
      c.fill();
    }
    this.glows.set(key, g);
    return g;
  }

  /** A mostly-steady monitor light with the occasional tiny electronic flutter. */
  private deskLight(id: string): number {
    if (this.reduceMotion.matches) return 0.88;
    let seed = 0;
    for (let i = 0; i < id.length; i++) seed = (seed * 31 + id.charCodeAt(i)) | 0;
    const phase = (seed & 255) / 19;
    const shimmer = Math.sin(this.anim * 7 + phase) * 0.035;
    const flutter = Math.sin(this.anim * 29 + phase * 3) > 0.94 ? -0.12 : 0;
    return 0.88 + shimmer + flutter;
  }

  // ─── Frame ─────────────────────────────────────────────────────────────────

  private headY(p: Person): number {
    return p.py! - (SEATED.has(p.pose) ? 36 : 34) - (p.look.style === "fluff" || p.look.style === "bun" || p.look.style === "mohawk" ? 4 : 2);
  }

  private frame(t: number): void {
    requestAnimationFrame((n) => this.frame(n));
    const reduced = this.reduceMotion.matches;
    const layout = this.world.layout;
    if (t - this.lastFrame < (reduced ? 240 : 30) || !layout || !this.floor) return;
    const dt = Math.min(0.1, (t - this.lastFrame) / 1000);
    this.lastFrame = t;
    this.anim = reduced ? 0 : this.anim + dt;
    const world = this.world;
    const w = this.sc;

    const sel = this.selected ? world.people.get(this.selected) : undefined;
    if (this.follow && sel) {
      const [x, y] = iso(...world.position(sel));
      const k = reduced ? 1 : Math.min(1, dt * 5);
      this.camX += (x - this.camX) * k;
      this.camY += (y - 14 - this.camY) * k;
    }

    const bw = this.scene.width;
    const bh = this.scene.height;
    const ox = Math.round(this.camX - this.screen.width / 2 / this.zoom);
    const oy = Math.round(this.camY - this.screen.height / 2 / this.zoom);
    const day = this.daylightNow();
    const dusk = day > 0 && day < 1 ? 1 - Math.abs(day - 0.5) * 2 : 0;
    const night = 1 - day;
    const visible = (x: number, y: number, m: number) => x > ox - m && x < ox + bw + m && y > oy - m && y < oy + bh + m;

    w.setTransform(1, 0, 0, 1, 0, 0);
    w.globalCompositeOperation = "source-over";
    w.clearRect(0, 0, bw, bh);
    w.setTransform(1, 0, 0, 1, -ox, -oy);
    w.drawImage(this.floor.img, -this.floor.ox, -this.floor.oy);

    // Cast monitor light toward the chair on the floor layer so desks, chairs
    // and people can occlude it naturally.
    for (const d of this.items) {
      const it = d.item!;
      if (it.k !== "desk" || it.chair || !it.agent) continue;
      const owner = world.people.get(it.agent);
      if (!owner || owner.st === "leaving") continue;
      const [x, y] = iso(it.x - 0.55, it.y + 0.85);
      if (!visible(x, y, 28)) continue;
      w.save();
      w.globalCompositeOperation = "lighter";
      w.globalAlpha = (0.42 + night * 0.35) * this.deskLight(owner.id);
      w.drawImage(this.glow("100,215,225", 28), Math.round(x) - 28, Math.round(y) - 21);
      w.restore();
    }

    // Live wall details: windows follow the sky, the board shows tasks, the door flashes.
    const cleaner = [...world.people.values()].find(p => p.visitor === "window");
    const someoneWaiting = [...world.people.values()].some((p) => p.st === "waiting");
    for (const it of layout.items) {
      if (it.k === "window") this.drawWindow(it.x, it.y, day, dusk, visible, cleaner);
      else if (it.k === "board") {
        world.board.forEach((col, ci) => col.forEach((agent, i) => {
          const x = it.x + 0.1 + ci + (i % 3) * 0.29;
          const z = 50 - Math.floor(i / 3) * 8;
          faceY(w, it.y, x, x + 0.23, z, z + 6, (agent && world.people.get(agent)?.look.shirt) || "#f0c24a");
        }));
      } else if (it.k === "door") {
        faceY(w, it.y, it.x + 0.55, it.x + 0.95, 52, 57, someoneWaiting && (this.anim * 2) % 2 < 1.3 ? "#ff5a3c" : "#6b4029");
      }
    }

    // Collect everything with a footprint, then draw in dependency order.
    const list: Drawable[] = [];
    for (const d of this.items) if (visible(d.px!, d.py!, 70)) list.push(d);
    this.occupied.clear();
    const walkers: { p: Person; x: number; y: number }[] = [];
    for (const p of world.people.values()) {
      if (p.visitor === "window") {
        p.vis = false;
        continue;
      }
      if (p.occupiedStall != null) {
        this.occupied.add(p.occupiedStall);
        p.vis = false;
        continue;
      }
      const [x, y] = world.position(p);
      if (p.id !== "office:owner" && (p.go || p.pose === "stand")) walkers.push({ p, x, y });
      const [sx, sy] = iso(x, y);
      p.px = Math.round(sx);
      p.py = Math.round(sy);
      p.vis = visible(sx, sy, 50);
      if (p.vis && p.visitor === "pest" && ((p.pace ?? 1) > 1 || (!p.path && p.icon !== "tick"))) {
        // The mouse follows the same obstacle-free path a few steps ahead.
        const mouse = { ...p, t0: p.t0 - 0.5 };
        const [mx, my] = world.position(mouse);
        const [px, py] = iso(mx, my);
        list.push({ mouseDir: mouse.vd ?? p.dir, px, py, x0: mx - 0.1, x1: mx + 0.1, y0: my - 0.1, y1: my + 0.1 });
      }
      if (p.vis) list.push({ person: p, x0: x - 0.12, x1: x + 0.12, y0: y - 0.12, y1: y + 0.12 });
    }
    for (const c of world.cats.values()) {
      const [x, y] = world.position(c);
      const [sx, sy] = iso(x, y);
      if (visible(sx, sy, 20)) list.push({ cat: c, px: Math.round(sx), py: Math.round(sy), x0: x - 0.15, x1: x + 0.15, y0: y - 0.15, y1: y + 0.15 });
    }
    this.swingDoor(dt, walkers);
    this.idle.update(world.people, this.anim);
    const grid = new Map<number, Drawable[]>();
    const cell = (x: number, y: number) => ((x / 3) | 0) * 4096 + ((y / 3) | 0);
    for (const d of list) {
      const k = cell(d.x0, d.y0);
      (grid.get(k) ?? grid.set(k, []).get(k)!).push(d);
      d.drawn = false;
    }
    list.sort((a, b) => a.x0 + a.y0 - b.x0 - b.y0);
    const draw = (d: Drawable) => {
      if (d.drawn) return;
      d.drawn = true;
      const cx = (d.x0 / 3) | 0;
      const cy = (d.y0 / 3) | 0;
      for (let i = -1; i < 2; i++) {
        for (let j = -1; j < 2; j++) {
          for (const o of grid.get((cx + i) * 4096 + cy + j) ?? []) if (!o.drawn && inFront(d, o) && !inFront(o, d)) draw(o);
        }
      }
      this.drawOne(d);
    };
    for (const d of list) draw(d);
    if (this.shaftRoof) w.drawImage(this.shaftRoof.img, this.shaftRoof.x, this.shaftRoof.y);
    if (this.bulbs.length) this.drawBulbs(visible);
    // A light over your office door: it flashes while someone needs your decision.
    {
      const [dx, dy] = layout.door;
      const on = someoneWaiting && (this.anim * 2) % 2 < 1.3;
      box(w, dx - 0.2, dy - 0.12, OFFICE_WALL_H, 0.4, 0.1, 4, on ? "#ffb09e" : "#7d8c99", on ? "#ff5a3c" : "#5d6b78", on ? "#c93f26" : "#4a5661");
    }

    if (night > 0) this.applyNight(night, ox, oy, visible);
    const sky = world.environment?.sky;
    if (sky && ["Cloudy","Fog","Rain","Storm"].includes(sky)) {
      w.save();
      w.globalCompositeOperation = "source-atop";
      w.fillStyle = sky === "Storm" ? (!reduced && this.anim % 19 > 18.8 ? "#e5f3ff55" : "#27345733")
        : sky === "Fog" ? "#c4d2df22" : "#43558018";
      w.fillRect(ox,oy,bw,bh);
      w.restore();
    }
    this.updateParticles(dt, reduced, visible);

    const now = world.now();
    for (const [id, result] of world.chatResults) {
      if (now - result.start >= 1.6) world.chatResults.delete(id);
    }
    if (this.zoom >= 1) {
      for (const p of world.people.values()) {
        if (!p.vis || !p.icon || world.chatResults.has(p.id) || (p.say && p.sayT > now)) continue;
        const hop = p.icon === "bang" || p.icon === "ask" ? Math.round(Math.abs(Math.sin(this.anim * 4)) * 2) : 0;
        drawIcon(w, p.px!, this.headY(p) - hop, p.icon as Icon);
      }
    }

    this.out.imageSmoothingEnabled = this.zoom < 1;
    this.out.clearRect(0, 0, this.screen.width, this.screen.height);
    this.out.drawImage(this.scene, 0, 0, bw * this.zoom, bh * this.zoom);
    this.drawLabels(ox, oy);
  }

  /** Christmas lights: the wire, then the bulbs, over everything else. */
  private drawBulbs(visible: (x: number, y: number, m: number) => boolean): void {
    const w = this.sc;
    w.fillStyle = "rgba(40,48,40,.55)";
    let prev: [number, number] | null = null;
    let prevStrand = -2;
    for (const b of this.bulbs) {
      const [sx, sy] = iso(b.x, b.y, b.z);
      if (prev && b.strand === prevStrand && b.strand >= 0 && (visible(sx, sy, 20) || visible(prev[0], prev[1], 20))) {
        // A one-pixel wire between neighbouring bulbs.
        const steps = Math.max(1, Math.round(Math.hypot(sx - prev[0], sy - prev[1])));
        for (let k = 0; k < steps; k++) w.fillRect(Math.round(prev[0] + ((sx - prev[0]) * k) / steps), Math.round(prev[1] + ((sy - prev[1]) * k) / steps) - 1, 1, 1);
      }
      prev = [sx, sy];
      prevStrand = b.strand;
    }
    this.bulbs.forEach((b, i) => {
      const [sx, sy] = iso(b.x, b.y, b.z);
      if (!visible(sx, sy, 4)) return;
      w.fillStyle = lit(b, i, this.anim) ? BULB_COLOURS[b.colour] : "#5b5560";
      w.fillRect(Math.round(sx) - 1, Math.round(sy), 2, 2);
    });
  }

  private drawWindow(x: number, y: number, day: number, dusk: number, visible: (x: number, y: number, m: number) => boolean, cleaner?: Person): void {
    const w = this.sc;
    const [sx, sy] = iso(x, y);
    if (!visible(sx, sy, 90)) return;
    faceX(w, x, y, y + 1.5, 27, 57, dusk > 0.1 ? mix([134, 120, 160], [240, 150, 90], dusk) : mix([32, 38, 74], [134, 201, 214], day));
    faceX(w, x, y, y + 1.5, 27, 38, dusk > 0.1 ? "#f0a860" : mix([52, 52, 96], [190, 226, 220], day));
    for (let i = 0; i < 6; i++) {
      // Skyline; windows light up at night.
      const h = 4 + ((i * 5 + Math.floor(y * 3)) % 9);
      faceX(w, x, y + i * 0.25, y + i * 0.25 + 0.22, 27, 27 + h, mix([24, 26, 52], [88, 140, 146], day));
      if (day < 0.4 && i % 2) faceX(w, x, y + i * 0.25 + 0.06, y + i * 0.25 + 0.14, 27 + h - 4, 27 + h - 2, "#ffd35a");
    }
    const sky = this.world.environment?.sky;
    if (sky === "Fog" || sky === "Cloudy" || sky === "Rain" || sky === "Storm")
      faceX(w,x,y,y+1.5,27,57,sky === "Fog" ? "#dbebefbb" : sky === "Storm" ? "#29354caa" : "#77899877");
    if (sky === "Rain" || sky === "Storm" || sky === "Wind") {
      for (let i = 0; i < (sky === "Storm" ? 28 : 15); i++) {
        const gust = sky === "Wind";
        const fy = y + ((i*.377 + y + this.anim * (gust ? 1.3 : .18)) % 1.34);
        const z = 53 - ((i*7.7 + this.anim * (gust ? 4 : 49)) % 25);
        faceX(w,x,fy,fy+(gust ? .15 : .065),z,z+(gust ? 2 : 4),gust ? "#cb923e" : "#cceaff");
      }
    }
    if (sky === "Rainbow") {
      ["#fc816b","#ffd473","#70d291","#6eb4ed","#aa8dd4"].forEach((c,i) =>
        faceX(w,x,y,y+1.5,54-i*2,56-i*2,c));
    }
    if (cleaner && cleaner.x === x && cleaner.y === y) {
      drawWindowCleaner(w, cleaner, this.anim, this.world.now() - cleaner.since);
    }
    faceX(w, x, y + 0.71, y + 0.79, 27, 57, "#7a4a30");
    faceX(w, x, y, y + 1.5, 42, 43.5, "#7a4a30");
    faceX(w, x, y - 0.15, y + 1.65, 24, 27, "#a96a42");
    if (day > 0.3 && (!sky || sky === "Clear" || sky === "Rainbow")) top(w, x + 0.4, y + 0.2, 2.6, 1.4, 0, `rgba(255,226,150,${0.2 * day})`);
    if (sky === "Snow" || (!sky && this.world.layout?.season === "christmas")) {
      // Snow on the sill, and flakes drifting past.
      faceX(w, x, y, y + 1.5, 27, 29, "#fbfbff");
      for (let i = 0; i < 5; i++) {
        const fy = y + 0.1 + ((i * 0.31 + this.anim * 0.05) % 1.3);
        const fz = 56 - ((i * 7.3 + this.anim * 6) % 26);
        faceX(w, x, fy, fy + 0.05, fz, fz + 1, "#fbfbff");
      }
    }
  }

  /** How far open each door is: 0 shut, 1 wide open. */
  private occupied = new Set<number>();
  private doorOpen = new Map<LayoutItem, number>();

  /** Doors open for anyone in the doorway and swing shut after them. */
  private swingDoor(dt: number, walkers: { p: Person; x: number; y: number }[]): void {
    for (const d of this.items) {
      const it = d.item!;
      if (it.k !== "officedoor" && it.k !== "kitchendoor" && it.k !== "serverdoor" && it.k !== "wcdoor" && it.k !== "stall") continue;
      if (it.stall != null && this.occupied.has(it.stall)) {
        this.doorOpen.set(it, 0);
        continue;
      }
      const [cx, cy] = it.dir ? [it.x, it.y + 0.7] : [it.x + (it.k === "stall" ? 1 : 0.7), it.y];
      let near = false;
      for (const { p, x, y } of walkers) {
        // Passers-by leave other stalls shut. Someone interrupted inside can always exit.
        if (it.k === "stall" && y >= cy && p.stallDoor !== it.stall) continue;
        // In the doorway: close across the wall, anywhere along the door.
        const [across, along] = it.dir ? [x - cx, y - cy] : [y - cy, x - cx];
        if (Math.abs(across) < (it.k === "stall" ? 1 : 0.75) && Math.abs(along) < 0.85) {
          near = true;
          break;
        }
      }
      this.doorOpen.set(it, clamp((this.doorOpen.get(it) ?? 0) + (near ? 3 : -2) * Math.min(dt, 0.1), 0, 1));
    }
  }

  /**
   * A door and its posts. Your office's is red (a wreath at Christmas), the
   * server room's is steel with a warning stripe. In a wall along x it opens
   * towards -y; along y (dir 1), hinged at its back end, towards -x.
   */
  private drawDoor(it: LayoutItem): void {
    const w = this.sc;
    const wc = it.k === "wcdoor";
    const stall = it.k === "stall";
    const open = this.doorOpen.get(it) ?? 0;
    if (stall) it = { ...it, x: it.x + 0.3 };
    const H = wc ? 49 : OFFICE_WALL_H;
    const steel = it.k === "serverdoor";
    const alongY = it.dir === 1;
    // Along the wall (a), and the way it opens (n).
    const [ax, ay] = alongY ? [0, 1] : [1, 0];
    const [nx, ny] = alongY ? [-1, 0] : [0, -1];
    const post = (u0: number, u1: number) =>
      alongY
        ? box(w, it.x - 0.16, it.y + u0, 0, 0.16, u1 - u0, H, "#a98a63", "#7a4a30", "#5f3826")
        : box(w, it.x + u0, it.y - 0.16, 0, u1 - u0, 0.16, H, "#a98a63", "#7a4a30", "#5f3826");
    const swing = 1 - (1 - open) ** 2;
    const a = (swing * Math.PI) / 2;
    const L = 1.2;
    const hx = it.x + ax * 0.1 - (alongY ? 0.04 : 0);
    const hy = it.y + ay * 0.1 - (alongY ? 0 : 0.04);
    // The door's direction: along the wall when shut, out along n when open.
    const dx = ax * Math.cos(a) + nx * Math.sin(a);
    const dy = ay * Math.cos(a) + ny * Math.sin(a);
    const at = (u: number, z: number) => iso(hx + dx * L * u, hy + dy * L * u, z);
    const panel = (u0: number, u1: number, z0: number, z1: number, col: string) => fillPoly(w, [at(u0, z0), at(u1, z0), at(u1, z1), at(u0, z1)], col);
    post(0, 0.1);
    const [face, dark, glass] = wc || stall || it.k === "kitchendoor" ? ["#397b83", "#275969", "#63999c"] : steel ? ["#8d969e", "#6f7880", "#bfe3f0"] : ["#c93f26", "#a93420", "#f7d98a"];
    panel(0, 1, 0, H - 1, swing > 0.5 ? dark : face);
    panel(0.15, 0.85, 22, 36, glass);
    panel(0.15, 0.85, 4, 17, dark);
    panel(0.8, 0.9, 18, 21, steel ? "#d8dde1" : "#ffd35a");
    if (wc) {
      box(w, it.x, it.y - 0.16, H, 1.4, 0.16, 66 - H, "#a98a63", "#efd8ab", "#d9bd8e");
      faceY(w, it.y, it.x + 0.12, it.x + 1.28, 51, 64, "#244b5a");
      const glyph = ["1000100111", "1000101000", "1010101000", "1010101000", "0101000111"];
      glyph.forEach((row, i) => {
        for (let j = 0; j < row.length; j++) {
          if (row[j] === "0") continue;
          const x = it.x + 0.25 + j * 0.09;
          faceY(w, it.y, x, x + 0.09, 60 - i * 2, 62 - i * 2, "#fffbe6");
        }
      });
    } else if (stall) {
      const busy = this.occupied.has(it.stall!);
      panel(0.32, 0.68, 26, 33, "#203945");
      panel(0.38, 0.62, 27, 32, busy ? "#ff5146" : "#76f6a7");
      if (busy) panel(0.4, 0.6, 29, 30, "#fffbe6");
    } else if (steel) panel(0.1, 0.9, 18, 20, "#e0a83a");
    else if (this.world.layout?.season === "christmas") {
      panel(0.3, 0.7, 24, 37, "#2f6b45");
      panel(0.4, 0.6, 27, 34, "#c93f26");
    }
    post(1.3, 1.4);
    if (alongY) top(w, it.x - 0.16, it.y, 0.16, 1.4, H, "#a98a63");
    else top(w, it.x, it.y - 0.16, 1.4, 0.16, H, "#a98a63");
  }

  private drawOne(d: Drawable): void {
    const w = this.sc;
    const world = this.world;
    if (d.mouseDir != null) return drawMouse(w, d.px!, d.py!, d.mouseDir, this.anim);
    if (d.person) {
      const p = d.person;
      const seated = !p.go && SEATED.has(p.pose);
      const pose = p.go ? "walk" : seated ? p.pose : "stand";
      const seed = (p.seed ??= (p.since * 13) % 17);
      const frame = pose === "walk" ? Math.floor((this.anim + seed) * 6) % 4 : pose === "type" ? Math.floor(this.anim * 7 + seed) % 2 : 0;
      if (p.id === this.selected || p.id === this.hovered) {
        w.fillStyle = p.id === this.selected ? "#ffd35a" : "rgba(255,255,255,.65)";
        w.fillRect(p.px! - 8, p.py! - 3, 16, 6);
        w.fillRect(p.px! - 11, p.py! - 1, 22, 2);
      }
      if (!seated) {
        w.fillStyle = "rgba(40,20,14,.28)";
        w.fillRect(p.px! - 6, p.py! - 2, 12, 4);
        w.fillRect(p.px! - 8, p.py! - 1, 16, 2);
      }
      const blink = (this.anim + seed) % 4 < 0.14;
      const extras = { cleaning: !!p.cleaning, carry: !!p.carry, santa: world.layout?.season === "christmas" && p.look.style !== "cap" };
      const idle = this.idle.active.get(p.id);
      if (idle && idle.action !== "hide") {
        drawIdle(w, p, idle, this.anim, blink, extras, world.people.get(idle.partner ?? ""));
        return;
      }
      const dir = p.go ? p.vd! : p.dir;
      w.drawImage(personSprite(p.id, p.look, dir, pose === "sofa" ? "sit" : pose, frame, blink, p.mug, extras), p.px! - 17, p.py! - 42);
      if (p.eating) {
        const bite = (1 + Math.sin(this.anim * 3)) / 2;
        const x = p.px! + (dir === 0 ? 1 : -1) * Math.round(10 - 5 * bite);
        const y = p.py! - 14 - Math.round(bite * 8);
        w.fillStyle = p.look.skin;
        w.fillRect(x - 2, y, 5, 4);
        w.fillStyle = "#ffbf54";
        w.fillRect(x - 3, y - 3, 7, 4);
        w.fillStyle = "#7aab44";
        w.fillRect(x - 3, y - 1, 7, 1);
      }
      if (p.washing) {
        const rub = Math.round(Math.sin(this.anim * 12) * 2);
        w.fillStyle = p.look.skin;
        w.fillRect(p.px! + 5, p.py! - 17 + rub, 6, 3);
        w.fillStyle = "#78d9ff";
        w.fillRect(p.px! + 13, p.py! - 27, 2, 8);
        w.fillStyle = "#f3fffe";
        for (let i = 0; i < 4; i++) {
          w.fillRect(p.px! + 8 + i * 2, p.py! - 17 - Math.floor((this.anim * 10 + i * 5) % 8), 2, 2);
        }
      }
      if (p.visitor || p.effect) drawVisitor(w, p, dir, this.anim);
      if (p.cleaning) drawCleaning(w, p, dir, this.anim);
      if (idle) drawIdle(w, p, idle, this.anim, blink, extras);
      return;
    }
    if (d.cat) {
      const c = d.cat;
      const variant = Number(c.id.slice(3)) || 0;
      if (c.kind === "dog") drawDog(w, d.px!, d.py! - (c.nap && !variant ? 4 : 0), c.go ? c.vd! : c.dir, c.nap && !c.go, Math.floor(this.anim * 8) % 2, variant);
      else drawCat(w, d.px!, d.py! - (c.nap && !variant ? 4 : 0), c.go ? c.vd! : c.dir, c.nap && !c.go, Math.floor(this.anim * 8) % 2, variant);
      return;
    }
    const it = d.item!;
    if (it.k === "desk" && !it.chair) {
      const owner = it.agent ? world.people.get(it.agent) : undefined;
      const desk = owner ? deskSprite(owner.look.shirt, owner.look.shirt2, owner.level) : deskSprite(...EMPTY_DESK);
      w.drawImage(desk.img, d.px! + desk.x, d.py! + desk.y);
      if (owner && owner.st !== "leaving") {
        // The screen faces the chair (-x). Show its reflection on the desktop
        // before drawing the monitor casing and accessories over it.
        const failed = owner.st === "failed";
        const rgb = failed ? "255,90,60" : "140,225,220";
        const light = this.deskLight(owner.id) * (failed && (this.anim * 6) % 2 >= 1 ? 0.5 : 1);
        w.save();
        w.translate(d.px!, d.py!);
        top(w, 0.02, 0.38, 0.48, 1, 14, `rgba(${rgb},${0.48 * light})`);
        top(w, 0.24, 0.5, 0.26, 0.76, 14, `rgba(${rgb},${0.42 * light})`);
        w.restore();
      }
      if (!it.agent) return;
      const christmas = world.layout?.season === "christmas";
      // A reserved desk remains visibly equipped while its agent is away; its
      // dark screen makes offline state unambiguous.
      const stuff = owner
        ? deskTopSprite(owner.level, owner.look.shirt, christmas, owner.deskStyle && owner.deskStyle !== "auto" ? owner.deskStyle : owner.defaultDesk)
        : deskTopSprite(1, "#443f4a", false);
      w.drawImage(stuff.img, d.px! + stuff.x, d.py! + stuff.y);
      if (!owner) return;
      if (christmas && hasPerk(owner.level, "plant")) {
        // The mini tree's own lights.
        const [tx, ty] = iso(MINI_TREE.x, MINI_TREE.y, 0);
        MINI_TREE.bulbs.forEach(([dx, dz], i) => {
          if ((Math.floor(this.anim * 3 + i * 0.7) + i) % 3 === 0) return;
          w.fillStyle = BULB_COLOURS[i % BULB_COLOURS.length];
          w.fillRect(d.px! + tx + dx, d.py! + ty - dz, 2, 2);
        });
      }
      return;
    }
    if (it.chair) {
      const owner = it.agent ? world.people.get(it.agent) : undefined;
      const chair = owner ? chairSprite(owner.level, owner.look.shirt, owner.look.shirt2) : chairSprite();
      const idle = owner && this.idle.active.get(owner.id);
      if (idle?.action === "fall" || idle?.action === "spin") {
        w.save();
        w.translate(d.px!, d.py!);
        w.rotate(lean(idle, this.anim));
        if (idle.action === "spin") w.scale(Math.cos((this.anim - idle.start) / idle.duration * 6 * Math.PI), 1);
        w.drawImage(chair.img, chair.x, chair.y);
        w.restore();
      } else w.drawImage(chair.img, d.px! + chair.x, d.py! + chair.y);
      return;
    }
    if (it.k === "officedoor" || it.k === "kitchendoor" || it.k === "serverdoor" || it.k === "wcdoor") return this.drawDoor(it);
    if (it.sprite) w.drawImage(it.sprite.img, d.px! + it.sprite.x, d.py! + it.sprite.y);
    if (it.k === "stall") return this.drawDoor(it);
    if (it.k === "xmastree") {
      // Twinkling lights on the tree.
      const lights: Array<[number, number]> = [[-12, 9], [10, 11], [-6, 19], [9, 22], [-9, 28], [3, 27], [6, 36], [-5, 40], [1, 44]];
      const colours = ["#ff5a3c", "#ffd35a", "#62d39a", "#6fb6ff"];
      lights.forEach(([dx, dz], i) => {
        if ((Math.floor(this.anim * 3 + i * 0.6) + i) % 3 === 0) return;
        w.fillStyle = colours[i % 4];
        w.fillRect(d.px! + dx, d.py! - dz, 2, 2);
      });
    }
    if (it.k === "rack") {
      const site = this.world.monitors[it.rack ?? -1];
      if (!site) return;
      const colour = site.state === "up" ? "#62d39a" : "#ff493e";
      w.translate(d.px!, d.py!);
      for (let row = 0; row < 5; row++) {
        for (let led = 0; led < 3; led++) {
          if ((Math.floor(this.anim * 3 + row * 1.7 + led * 2.3) * 7919 + row * 31 + led) % 5 < 3) {
            faceY(w, 0.8, 0.18 + led * 0.15, 0.26 + led * 0.15, 5 + row * 7, 6.5 + row * 7, colour);
          }
        }
      }
      w.translate(-d.px!, -d.py!);
    }
  }

  /** Multiply a dusky tint over the scene, with glows punched out around lights. */
  private applyNight(night: number, ox: number, oy: number, visible: (x: number, y: number, m: number) => boolean): void {
    const { sc: w, lc: l, mc: m, light, mask, scene } = this;
    m.globalCompositeOperation = "copy";
    m.drawImage(scene, 0, 0);
    l.globalCompositeOperation = "source-over";
    l.globalAlpha = 1;
    l.fillStyle = mix([255, 255, 255], [112, 104, 170], night);
    l.fillRect(0, 0, light.width, light.height);
    l.globalCompositeOperation = "lighter";
    l.globalAlpha = night;
    const glow = (x: number, y: number, z: number, r: number, rgb: string) => {
      const [sx, sy] = iso(x, y, z);
      if (visible(sx, sy, r)) l.drawImage(this.glow(rgb, r), Math.round(sx - ox - r), Math.round(sy - oy - r * 0.75));
    };
    for (const d of this.items) {
      const it = d.item!;
      if (it.k === "lamp") glow(it.x, it.y, 24, 78, "255,200,100");
      else if (it.k === "coffee") glow(it.x + 0.7, 0.6, 26, 46, "255,190,110");
      else if (it.k === "desk" && !it.chair && it.agent) {
        const p = this.world.people.get(it.agent);
        if (!p) continue;
        if (hasPerk(p.level, "lamp") && p.st !== "paused") glow(it.x + 0.2, it.y + 0.2, 20, 34, "255,200,110");
        // A mini Christmas tree on the desk glows too.
        if (this.bulbs.length && hasPerk(p.level, "plant")) glow(it.x + MINI_TREE.x, it.y + MINI_TREE.y, 25, 26, "255,190,120");
      }
    }
    for (const p of this.world.people.values()) {
      if (p.visitor !== "guard" || !p.vis) continue;
      const dir = p.go ? p.vd! : p.dir;
      const x = p.px! + (dir === 1 || dir === 2 ? -46 : 46);
      const y = p.py! + (dir > 1 ? -9 : 13) + Math.sin(this.anim * 2.3) * 6;
      l.drawImage(this.glow("255,240,145", 32), Math.round(x - ox - 32), Math.round(y - oy - 24));
    }
    const [dx, dy] = this.world.layout!.door;
    glow(dx, dy, 30, 46, "255,170,70");
    // Christmas lights glow once the light fades, and the tree most of all.
    this.bulbs.forEach((b, i) => {
      if (lit(b, i, this.anim)) glow(b.x, b.y, b.z, GLOW, BULB_GLOWS[b.colour]);
    });
    for (const d of this.items) {
      if (d.item!.k === "xmastree") glow(d.item!.x, d.item!.y, 28, 70, "255,200,120");
    }
    w.setTransform(1, 0, 0, 1, 0, 0);
    w.globalCompositeOperation = "multiply";
    w.drawImage(light, 0, 0);
    w.globalCompositeOperation = "destination-in";
    w.drawImage(mask, 0, 0);
    w.globalCompositeOperation = "source-over";
    w.setTransform(1, 0, 0, 1, -ox, -oy);
  }

  private updateParticles(dt: number, reduced: boolean, visible: (x: number, y: number, m: number) => boolean): void {
    const w = this.sc;
    if (!reduced && (this.sparkTimer -= dt) < 0) {
      this.sparkTimer = 0.16;
      for (const site of this.world.monitors) {
        if (site.state === "up") continue;
        const rack = this.items.find(d => d.item?.rack === site.slot);
        if (!rack?.item) continue;
        const [x,y] = iso(rack.item.x + 0.4, rack.item.y + 0.8, 40);
        if (visible(x,y,24)) this.particles.push({ kind: "smoke", x, y, vx: Math.random()*6-3, vy: -12, t: 1.5, size: 2, colour: "#827a88" });
      }
      for (const p of this.world.people.values()) {
        if (!p.seat) continue;
        const [x, y] = iso(p.seat[0] + 1.2, p.seat[1], 30);
        if (!visible(x, y, 20)) continue;
        if (p.st === "failed") {
          this.particles.push({ kind: "smoke", x: x + Math.random() * 8 - 5, y, vx: Math.random() * 6 - 2, vy: -14, t: 2.2, size: 2 + Math.random() * 2, colour: ["#5b5560", "#443f4a", "#8a838f"][(Math.random() * 3) | 0] });
        } else if (p.pose === "type" && !p.path && Math.random() < 0.1) {
          this.particles.push({ kind: "pip", x, y, vx: Math.random() * 6 - 3, vy: -20, t: 1.4, size: 2, colour: ["#ffd35a", "#9fe0dd", p.look.shirt][(Math.random() * 3) | 0] });
        }
      }
    }
    for (let i = this.particles.length; i--; ) {
      const s = this.particles[i];
      s.t -= dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      if (s.kind === "pop") s.vy += 90 * dt;
      if (s.kind === "smoke") s.size += dt * 1.2;
      if (s.t <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      const size = s.kind === "smoke" ? Math.round(s.size) : 2;
      w.fillStyle = s.colour;
      w.fillRect(Math.round(s.x), Math.round(s.y), size, size);
    }
  }

  /** Text is drawn at screen resolution, on top of the scaled scene. */
  private drawLabels(ox: number, oy: number): void {
    const c = this.out;
    const { dpr, zoom } = this;
    const toScreen = (x: number, y: number) => [(x - ox) * zoom, (y - oy) * zoom];
    const font = (px: number, bold = false) => `${bold ? "700 " : ""}${Math.round(px * dpr)}px ${FONT}`;
    c.textAlign = "center";
    c.textBaseline = "middle";
    const tag = (text: string, x: number, y: number, bg: string, fg: string, size = 13, bold = false) => {
      c.font = font(size, bold);
      const tw = c.measureText(text).width + 10 * dpr;
      const th = (size + 6) * dpr;
      x = clamp(x, tw / 2, this.screen.width - tw / 2);
      c.fillStyle = bg;
      c.fillRect(Math.round(x - tw / 2), Math.round(y - th / 2), Math.round(tw), Math.round(th));
      c.fillStyle = fg;
      c.fillText(text, x, y + dpr);
    };
    const layout = this.world.layout!;
    if (zoom / dpr >= 1) {
      for (const room of layout.rooms ?? []) {
        const [x, y] = toScreen(...iso(room.x + room.w / 2, room.y + room.h));
        tag(room.name, x, y + 4 * dpr, "rgba(43,62,78,.86)", "#e9f1f6");
      }
      if (layout.study) {
        const s = layout.study;
        const [x, y] = toScreen(...iso(s.x + s.w / 2, s.y + s.h));
        tag(s.name, x, y + 4 * dpr, "rgba(47,94,74,.9)", "#f3e3c2");
      }
      const kitchen = layout.areas?.find(a => a.kind === "kitchen");
      if (kitchen) {
        const [x, y] = toScreen(...iso(kitchen.x + kitchen.w / 2, kitchen.y + kitchen.h));
        tag("Kitchen", x, y + 4 * dpr, "rgba(47,94,74,.9)", "#f3e3c2");
      }
      if (layout.servers) {
        const s = layout.servers;
        const [x, y] = toScreen(...iso(s.x + s.w / 2, s.y + s.h));
        tag(s.name, x, y + 4 * dpr, "rgba(60,66,74,.9)", "#e6ebef");
      }
    }
    const names = zoom / dpr >= 2 || this.showNames;
    const now = this.world.now();
    for (const p of this.world.people.values()) {
      if (!p.vis) continue;
      const lit = p.id === this.selected || p.id === this.hovered;
      if (!lit && (!names || p.effect === "pose" || p.effect === "slice")) continue;
      const [x, y] = toScreen(p.px!, p.py!);
      tag(p.name, x, y + 9 * dpr, lit ? "#ffd35a" : "rgba(251,238,211,.86)", "#38241d", 13, lit);
    }
    for (const p of this.world.people.values()) {
      if (!p.vis || !p.say || this.world.chatResults.has(p.id) || p.sayT <= now || (zoom / dpr < 1.5 && p.id !== this.selected)) continue;
      c.font = font(14);
      const lines = this.wrap(p.say, 190 * dpr).slice(0, 3);
      const bw = Math.max(...lines.map((l) => c.measureText(l).width)) + 16 * dpr;
      const bh = (lines.length * 18 + 8) * dpr;
      let [x, y] = toScreen(p.px!, this.headY(p));
      x = clamp(x, bw / 2 + 2, this.screen.width - bw / 2 - 2);
      y = Math.max(bh + 4 * dpr, y);
      c.fillStyle = "#38241d";
      c.fillRect(Math.round(x - bw / 2 - 2 * dpr), Math.round(y - bh - 2 * dpr), Math.round(bw + 4 * dpr), Math.round(bh + 4 * dpr));
      c.fillStyle = "#fff";
      c.fillRect(Math.round(x - bw / 2), Math.round(y - bh), Math.round(bw), Math.round(bh));
      c.fillStyle = "#38241d";
      lines.forEach((line, i) => c.fillText(line, x, y - bh + (13 + i * 18) * dpr));
    }
    // Give the result priority over the chat bubble while it floats up.
    for (const [id, result] of this.world.chatResults) {
      const p = this.world.people.get(id);
      if (!p?.vis) continue;
      const partner = this.world.people.get(result.partner);
      const age = Math.max(0, now - result.start);
      let [x, y] = toScreen(p.px!, this.headY(p));
      // Keep the two signs apart even when zoomed out or aligned vertically.
      if (partner?.vis) {
        const gap = (p.px! - partner.px!) * zoom;
        const side = Math.sign(gap) || (id < partner.id ? -1 : 1);
        x += side * Math.max(0, 15 * dpr - Math.abs(gap) / 2);
      }
      const reduced = this.reduceMotion.matches;
      y = Math.max(12 * dpr, y - (12 + (reduced ? 0 : age * 15)) * dpr);
      c.save();
      c.font = font(19, true);
      c.lineJoin = "round";
      c.lineWidth = 4 * dpr;
      c.strokeStyle = "#fffdf4";
      c.fillStyle = result.delta > 0 ? "#087c38" : "#c52232";
      c.globalAlpha = reduced ? 1 : clamp((1.6 - age) / 0.4, 0, 1);
      const text = result.delta > 0 ? "+1" : "-1";
      c.strokeText(text, x, y);
      c.fillText(text, x, y);
      c.restore();
    }
  }

  private wrap(text: string, width: number): string[] {
    const lines = [""];
    for (const word of text.split(" ")) {
      const next = lines.at(-1) ? lines.at(-1) + " " + word : word;
      if (this.out.measureText(next).width > width && lines.at(-1)) lines.push(word);
      else lines[lines.length - 1] = next;
    }
    return lines;
  }
}
