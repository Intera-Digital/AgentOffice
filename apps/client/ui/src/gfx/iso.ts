/**
 * Isometric pixel-art primitives. One tile is 32×16 screen pixels; z is in
 * pixels straight up. Shapes are filled with a scanline rasteriser rather
 * than canvas paths so edges stay crisp at any zoom.
 */
export type Ctx = CanvasRenderingContext2D;
export type Pt = [number, number];

/** World (x, y, z) to screen pixels. */
export const iso = (x: number, y: number, z = 0): Pt => [(x - y) * 16, (x + y) * 8 - z];

export function canvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = Math.max(1, w);
  c.height = Math.max(1, h);
  return c;
}

export function ctx2d(c: HTMLCanvasElement): Ctx {
  return c.getContext("2d")!;
}

/** While drawing a sprite, the bounding box of everything filled. */
let bounds: [number, number, number, number] | null = null;

export function fillPoly(ctx: Ctx, pts: Pt[], color: string): void {
  let top = 1e9;
  let bottom = -1e9;
  for (const p of pts) {
    top = Math.min(top, p[1]);
    bottom = Math.max(bottom, p[1]);
  }
  ctx.fillStyle = color;
  for (let y = Math.round(top); y < Math.round(bottom); y++) {
    let left = 1e9;
    let right = -1e9;
    const mid = y + 0.5;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      if ((a[1] <= mid && b[1] > mid) || (b[1] <= mid && a[1] > mid)) {
        const x = a[0] + ((mid - a[1]) / (b[1] - a[1])) * (b[0] - a[0]);
        left = Math.min(left, x);
        right = Math.max(right, x);
      }
    }
    left = Math.round(left);
    right = Math.round(right);
    if (right > left) {
      ctx.fillRect(left, y, right - left, 1);
      if (bounds) {
        bounds[0] = Math.min(bounds[0], left);
        bounds[1] = Math.min(bounds[1], y);
        bounds[2] = Math.max(bounds[2], right);
        bounds[3] = Math.max(bounds[3], y + 1);
      }
    }
  }
}

/** Horizontal rectangle at height z. */
export const top = (ctx: Ctx, x: number, y: number, w: number, d: number, z: number, color: string) =>
  fillPoly(ctx, [iso(x, y, z), iso(x + w, y, z), iso(x + w, y + d, z), iso(x, y + d, z)], color);

/** Vertical face at constant x, spanning y0..y1 and z0..z1 (faces the viewer's right). */
export const faceX = (ctx: Ctx, x: number, y0: number, y1: number, z0: number, z1: number, color: string) =>
  fillPoly(ctx, [iso(x, y0, z0), iso(x, y1, z0), iso(x, y1, z1), iso(x, y0, z1)], color);

/** Vertical face at constant y, spanning x0..x1 and z0..z1 (faces the viewer's left). */
export const faceY = (ctx: Ctx, y: number, x0: number, x1: number, z0: number, z1: number, color: string) =>
  fillPoly(ctx, [iso(x0, y, z0), iso(x1, y, z0), iso(x1, y, z1), iso(x0, y, z1)], color);

/** A solid block: top, front (y side) and right (x side) faces. */
export function box(ctx: Ctx, x: number, y: number, z: number, w: number, d: number, h: number, topColor: string, front: string, side: string): void {
  faceY(ctx, y + d, x, x + w, z, z + h, front);
  faceX(ctx, x + w, y, y + d, z, z + h, side);
  top(ctx, x, y, w, d, z + h, topColor);
}

export interface Sprite {
  img: HTMLCanvasElement;
  /** Offset of the image's top-left from the anchor point. */
  x: number;
  y: number;
}

const sprites = new Map<string, Sprite>();

/** Draw once around an anchor at (0, 0), crop to what was drawn, and cache. */
export function sprite(key: string, draw: (ctx: Ctx) => void): Sprite {
  const hit = sprites.get(key);
  if (hit) return hit;
  const scratch = canvas(320, 320);
  const c = ctx2d(scratch);
  c.translate(160, 200);
  bounds = [160, 200, -160, -200];
  draw(c);
  const [x0, y0, x1, y1] = bounds;
  bounds = null;
  const img = canvas(x1 - x0, y1 - y0);
  ctx2d(img).drawImage(scratch, -(x0 + 160), -(y0 + 200));
  const s = { img, x: x0, y: y0 };
  sprites.set(key, s);
  return s;
}

export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Blend two RGB triples. */
export const mix = (a: number[], b: number[], t: number) => `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * t))})`;
