/**
 * Christmas lights round the edges of the office: along the tops of the walls,
 * round the tops of the meeting rooms' glass and along the reception counter
 * (the trees have their own). They twinkle all day and glow at dusk and after
 * dark.
 */
import type { LayoutView } from "@agent-office/protocol";

export interface Bulb {
  x: number;
  y: number;
  z: number;
  colour: number;
  /** Strand it hangs on (-1 = fixed to something), for drawing the wire. */
  strand: number;
}

export const BULB_COLOURS = ["#ff5a3c", "#ffd35a", "#62d39a", "#6fb6ff"];
export const BULB_GLOWS = ["255,110,80", "255,215,110", "120,230,160", "130,190,255"];

export function christmasLights({ W, D, items, rooms = [], study, servers, walls }: LayoutView): Bulb[] {
  const bulbs: Bulb[] = [];
  let n = 0;
  const put = (x: number, y: number, z: number, strand = -1) => bulbs.push({ x, y, z, colour: n++ % BULB_COLOURS.length, strand });

  // Wall tops.
  let strand = 0;
  for (const [x0, y0, x1, y1] of walls ?? [[0, 0, W, 0], [0, 0, 0, D]]) {
    if (y0 === y1) for (let x = x0 + 0.25; x < x1 - 0.2; x += 0.5) put(x, y0 + 0.02, 60, strand);
    else for (let y = y0 + 0.25; y < y1 - 0.2; y += 0.5) put(x0 + 0.02, y, 60, strand);
    strand++;
  }

  // Round the top rail of each meeting room's glass.
  for (const r of rooms) {
    for (let x = r.x + 0.2; x < r.x + r.w; x += 0.45) put(x, r.y, 31, strand), put(x, r.y + r.h, 31, strand + 1);
    for (let y = r.y + 0.2; y < r.y + r.h; y += 0.45) put(r.x + r.w, y, 31, strand + 2);
    strand += 3;
  }

  // Along the tops of the walls round your office and the server room (whose are low).
  for (const r of [study, servers]) {
    if (!r) continue;
    const z = r === servers ? 14 : 40;
    // Not across the server room's door.
    const door = r === servers ? items.find((it) => it.k === "serverdoor") : undefined;
    for (let x = r.x + 0.2; x < r.x + r.w; x += 0.45) if (!door || x < door.x - 0.1 || x > door.x + 1.5) put(x, r.y + r.h - 0.08, z, strand);
    for (let y = r.y + 0.2; y < r.y + r.h; y += 0.45) put(r.x + r.w - 0.08, y, z, strand + 1);
    strand += 2;
  }

  // Along the front of the reception counter.
  for (const it of items) {
    if (it.k === "reception") for (let x = 0.1; x < 2.2; x += 0.3) put(it.x + x, it.y + 0.5, 15);
  }
  return bulbs;
}

/** How far a bulb's glow reaches. */
export const GLOW = 22;

/** A desk plant at Christmas is a mini tree: where its trunk is on the desk, and its bulbs ([screen dx, height]). */
export const MINI_TREE: { x: number; y: number; bulbs: Array<[number, number]> } = {
  x: 0.76,
  y: 0.18,
  bulbs: [[-5, 20], [3, 21], [-3, 25], [2, 26], [-1, 30]],
};

/** Whether a bulb is lit right now: most are, a few blink off in turn. */
export const lit = (b: Bulb, i: number, anim: number) => (Math.floor(anim * 2 + i * 0.37) + i) % 4 !== 0;
