/**
 * Builds the office floor plan from teams of desks. The floor grows with the
 * number of agents: pods of up to 12 desks are packed into the smallest,
 * squarest room that fits, and the walls are dressed with as much furniture
 * as the room is long.
 *
 * Coordinates are in tiles. x runs along the back wall (y = 0), y along the
 * left wall (x = 0).
 */
import type { ItemKind, LayoutItem, LayoutView, Point, PodView } from "@agent-office/protocol";

export const POD_SIZE = 12;

export interface PodInput {
  key: string;
  name: string;
  /** Agent ids (null = empty desk kept so others don't shuffle). */
  slots: Array<string | null>;
}

/** Axis-aligned obstacle: [x0, y0, x1, y1]. */
export type Rect = [number, number, number, number];

export interface Spots {
  coffee: Point[];
  sofa: Point[];
  shelf: Point[];
  window: Point[];
  board: Point[];
  /** Where agents wait for a decision, by the door. */
  queue: Point[];
  /** By the lift. */
  lobby: Point[];
}

export interface Desk {
  seat: Point;
  /** Where a visitor stands to talk to whoever sits here. */
  side: Point;
}

export interface Layout extends LayoutView {
  solid: Rect[];
  desks: Record<string, Desk>;
  spots: Spots;
  lift: Point;
  cat: Point;
}

const DESK_PITCH_X = 3.6;
const DESK_PITCH_Y = 3.1;
const GAP = 1.2;
/** Room around the pods: corridor by the back wall and the left wall. */
const MARGIN_X = 3;
const MARGIN_Y = 3.4;

const columnsFor = (n: number) => (n <= 1 ? 1 : n <= 6 ? 2 : 3);

interface SizedPod extends PodInput {
  cols: number;
  w: number;
  h: number;
  x: number;
  y: number;
}

/** Shelf-pack pods into rooms of increasing width; keep the squarest smallest one. */
function packPods(pods: PodInput[]): { W: number; D: number; sized: SizedPod[] } {
  const sized: SizedPod[] = pods.map((p) => {
    const n = Math.max(1, p.slots.length);
    const cols = columnsFor(n);
    return { ...p, cols, w: cols * DESK_PITCH_X + 0.2, h: Math.ceil(n / cols) * DESK_PITCH_Y + 0.6, x: 0, y: 0 };
  });
  const minWidth = Math.max(8, ...sized.map((p) => p.w));
  const totalWidth = sized.reduce((sum, p) => sum + p.w + GAP, 0);
  let best: { W: number; D: number; at: Point[] } | null = null;

  for (let limit = minWidth; limit <= Math.max(minWidth, Math.min(totalWidth, 160)); limit += DESK_PITCH_X) {
    const placed: Array<{ x: number; y: number; w: number; h: number }> = [];
    let maxX = 0;
    let maxY = 0;
    for (const pod of sized) {
      let pos: { x: number; y: number } | null = null;
      for (const x of [0, ...placed.map((p) => p.x + p.w + GAP)]) {
        if (x > 0 && x + pod.w > limit + 0.01) continue;
        let y = 0;
        for (let moved = true; moved; ) {
          moved = false;
          for (const p of placed) {
            const overlaps =
              x < p.x + p.w + GAP - 0.01 && p.x < x + pod.w + GAP - 0.01 &&
              y < p.y + p.h + GAP - 0.01 && p.y < y + pod.h + GAP - 0.01;
            if (overlaps) {
              y = p.y + p.h + GAP;
              moved = true;
            }
          }
        }
        if (!pos || y < pos.y - 0.01 || (Math.abs(y - pos.y) < 0.02 && x < pos.x)) pos = { x, y };
      }
      placed.push({ ...pos!, w: pod.w, h: pod.h });
      maxX = Math.max(maxX, pos!.x + pod.w);
      maxY = Math.max(maxY, pos!.y + pod.h);
    }
    const W = Math.ceil(Math.max(12, MARGIN_X + maxX + GAP));
    const D = Math.ceil(Math.max(10, MARGIN_Y + maxY + GAP));
    const better =
      !best || W + D < best.W + best.D || (W + D === best.W + best.D && Math.abs(W - D) < Math.abs(best.W - best.D));
    if (better) best = { W, D, at: placed.map((p) => [p.x, p.y]) };
  }
  sized.forEach((p, i) => {
    p.x = MARGIN_X + best!.at[i][0];
    p.y = MARGIN_Y + best!.at[i][1];
  });
  return { W: best!.W, D: best!.D, sized };
}

export function buildLayout(pods: PodInput[]): Layout {
  const { W, D, sized } = packPods(pods);
  const items: LayoutItem[] = [];
  const solid: Rect[] = [];
  const desks: Record<string, Desk> = {};
  const spots: Spots = { coffee: [], sofa: [], shelf: [], window: [], board: [], queue: [], lobby: [] };
  const add = (k: ItemKind, x: number, y: number, rect?: Rect, extra?: Partial<LayoutItem>) => {
    items.push({ k, x, y, ...extra });
    if (rect) solid.push(rect);
  };

  // Desks.
  for (const pod of sized) {
    pod.slots.forEach((agent, i) => {
      const x = pod.x + 1 + (i % pod.cols) * DESK_PITCH_X;
      const y = pod.y + 0.8 + Math.floor(i / pod.cols) * DESK_PITCH_Y;
      add("desk", x + 0.7, y, [x + 0.7, y, x + 1.65, y + 1.8], { agent });
      if (agent) desks[agent] = { seat: [x, y + 0.9], side: [x, y + 1.95] };
    });
  }

  // Back wall: the essentials first, then decoration until the wall is full.
  let door = 0;
  let lift = 0;
  let cursor = 0.35;
  const backWall: Record<string, [number, (x: number) => void]> = {
    coffee: [2.5, (x) => {
      add("coffee", x, 0.1, [x, 0.1, x + 2.15, 0.85]);
      spots.coffee.push([x + 0.6, 1.25], [x + 1.4, 1.25]);
    }],
    board: [3.5, (x) => {
      add("board", x, 0);
      for (const dx of [0.6, 1.5, 2.4]) spots.board.push([x + dx, 0.8]);
    }],
    door: [1.7, (x) => {
      add("door", x, 0);
      door = x + 0.75;
    }],
    lift: [2.6, (x) => {
      add("lift", x, 0);
      lift = x + 0.85;
    }],
    rack: [1.1, (x) => add("rack", x, 0.15, [x, 0.15, x + 0.75, 0.95])],
    plant: [0.9, (x) => add("plant", x + 0.4, 0.45, [x + 0.1, 0.15, x + 0.7, 0.75])],
  };
  for (const k of ["coffee", "board", "door", "lift"]) {
    backWall[k][1](cursor);
    cursor += backWall[k][0];
  }
  const backDecor = ["rack", "plant", "board", "coffee", "plant", "rack", "board", "plant"];
  for (let n = 0; n < 200; ) {
    const k = backDecor[n++ % backDecor.length];
    if (cursor + backWall[k][0] > W - 0.2) {
      if ((n > backDecor.length && cursor + 1.1 > W - 0.2) || n % backDecor.length === 0) break;
      continue;
    }
    backWall[k][1](cursor);
    cursor += backWall[k][0];
  }
  for (let i = 0; i < 10; i++) spots.queue.push([Math.min(door + (i % 5) * 0.85, W - 0.5), 0.9 + Math.floor(i / 5) * 0.9]);
  for (let i = 0; i < 6; i++) spots.lobby.push([Math.min(lift + 1 + i * 0.8, W - 0.4), 2.5]);

  // Left wall.
  let along = 1.2;
  const leftWall: Record<string, [number, (y: number) => void]> = {
    shelf: [1.7, (y) => {
      add("shelf", 0.08, y, [0.08, y, 0.6, y + 1.3]);
      spots.shelf.push([1.1, y + 0.6]);
    }],
    window: [1.9, (y) => {
      add("window", 0, y);
      spots.window.push([0.9, y + 0.7]);
    }],
    sofa: [2.9, (y) => {
      add("window", 0, y + 0.5);
      add("sofa", 0.1, y, [0.1, y, 1.25, y + 2.6]);
      spots.sofa.push([0.95, y + 0.8], [0.95, y + 1.8]);
    }],
    lamp: [0.8, (y) => add("lamp", 0.5, y + 0.3, [0.25, y + 0.05, 0.75, y + 0.55])],
    plant: [0.9, (y) => add("plant", 0.45, y + 0.4, [0.15, y + 0.1, 0.75, y + 0.7])],
  };
  const leftDecor = ["shelf", "window", "sofa", "lamp", "window", "plant"];
  for (let n = 0; n < 400; ) {
    const k = leftDecor[n++ % leftDecor.length];
    if (along + leftWall[k][0] > D - 0.2) {
      if (n % leftDecor.length === 0) break;
      continue;
    }
    leftWall[k][1](along);
    along += leftWall[k][0];
  }

  add("plant", W - 0.5, D - 0.5, [W - 0.8, D - 0.8, W - 0.2, D - 0.2]);
  add("catbed", 1.9, D - 0.95);

  const podViews: PodView[] = sized.map(({ key, name, x, y, w, h }) => ({ key, name, x, y, w, h }));
  return { W, D, items, solid, desks, spots, lift: [lift, 0.6], door: [door, 0.6], cat: [2.35, D - 0.55], pods: podViews };
}

/** The part of the layout clients need. */
export function layoutView({ W, D, items, pods, door }: Layout): LayoutView {
  return { W, D, items, pods, door };
}
