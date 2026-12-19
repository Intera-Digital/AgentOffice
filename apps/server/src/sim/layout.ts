/**
 * Builds the office floor plan from teams of desks. The floor grows with the
 * number of agents: pods of up to 12 desks are packed into the smallest
 * floor that fits, and the walls are dressed with as much furniture as the
 * room is long.
 *
 * The plan, looking from the front: the main room is a rectangle, with
 * rooms built on outside it:
 *   - your office, off the left wall at the front (nothing tall stands in
 *     front of it there), its red door into the main room, where agents queue
 *     up the walkway for your decisions;
 *   - the server room, behind the back wall just past the lift, with its own
 *     door;
 *   - the meeting rooms down the outside of the right wall, glass towards
 *     the office, and along the outside of the front wall when there are many.
 * (Rooms built on behind the back or left wall must be at an end of it:
 * anything behind a tall wall that carries on in front of it would be hidden.)
 * Inside: the kitchen and board along the back wall, then reception and the
 * lift (the way in) at its far right end, and the team pods in between.
 *
 * Coordinates are in tiles. x runs along the back wall (y = 0), y down the
 * left. The main room starts at (STUDY_W, SERVER_H), after your office and
 * the server room.
 */
import type { AreaView, ItemKind, LayoutItem, LayoutView, Point, PodView, RoomView, Season } from "@agent-office/protocol";

export const POD_SIZE = 12;

/** Whose desk is in the corner office: yours. */
export const OWNER_ID = "office:owner";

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
  /** Round the water cooler. */
  cooler: Point[];
}

/** The front desk by the door: the manager stands behind it, visitors in front. */
export interface Reception {
  seat: Point;
  front: Point[];
}

export interface LayoutOptions {
  diners?: number;
  stalls?: number;
  savedSites?: number;
  season?: Season | null;
  /** Leave room for a reception desk (when there's a manager). */
  reception?: boolean;
}

export interface Desk {
  seat: Point;
  /** Where a visitor stands to talk to whoever sits here. */
  side: Point;
}

/** A place to be in a meeting: where to stand or sit, and which way to face. */
export interface Place {
  at: Point;
  dir: number;
  sit: boolean;
}

export interface Room extends RoomView {
  /** Chairs first, then standing room; up to 8 people. */
  places: Place[];
  centre: Point;
}

/** Your office: you at your desk, bookshelves behind. */
export interface Study extends RoomView {
  seat: Point;
  /** Just outside the door, and just inside it. */
  outside: Point;
  inside: Point;
  /** Where someone stands to hand you something, beside your chair. */
  beside: Point;
}

/** The server room: racks, and the door from the main room. */
export interface ServerRoom extends RoomView {
  /** Where someone stands to look over the racks. */
  spots: Point[];
}

export interface Layout extends LayoutView {
  seats: Place[];
  food: Point[];
  stalls: Point[];
  sinks: Point[];
  rooms: Room[];
  study: Study;
  servers: ServerRoom;
  areas: AreaView[];
  walls: Array<[number, number, number, number]>;
  reception: Reception | null;
  solid: Rect[];
  desks: Record<string, Desk>;
  spots: Spots;
  lift: Point;
  cat: Point;
}

const DESK_PITCH_X = 3.6;
const DESK_PITCH_Y = 3.1;
const GAP = 1.2;
/** Your office, built on outside the main room's left wall at the front. */
export const STUDY_W = 5.2;
const STUDY_H = 4.6;
/** Its door, in the shared wall (y from, to). */
const STUDY_DOOR: [number, number] = [STUDY_H - 1.8, STUDY_H - 0.4];
/** The server room, behind the back wall at its right end, and its door (x from, to, from its left wall). */
export const SERVER_H = 6;
const rackColumns = (options: LayoutOptions) => Math.max(5, Math.ceil((options.savedSites ?? 0) / 2));
const serverWidth = (options: LayoutOptions) => 2 + rackColumns(options) * 2;
const SERVER_DOOR: [number, number] = [0.4, 1.8];
/** Room around the pods: a walkway by the left wall, where agents queue for your door, and the back corridor. */
const MARGIN_X = 3;
const MARGIN_Y = 3.6;

/** A meeting room's footprint, walls included: a table for four along y, with room to walk round it. */
export const ROOM_W = 4.4;
export const ROOM_H = 4.8;
/** Corridor in front of the rooms. */
const CORRIDOR = 1.6;
const ROOMS_TOP = 0;
/** The gap in each room's glass, on the corridor side. */
const DOOR_FROM = 0.3;
const DOOR_TO = 1.6;
/** Glass is drawn thin, but blocks a band wide enough that pathfinding can't slip through. */
const GLASS = 0.15;

/** One meeting room per four agents (rounded up). */
export const roomsFor = (agents: number) => Math.ceil(Math.max(0, agents) / 4);

const columnsFor = (n: number) => (n <= 1 ? 1 : n <= 6 ? 2 : 3);

interface Block {
  w: number;
  h: number;
  x: number;
  y: number;
}

interface SizedPod extends PodInput, Block {
  cols: number;
}

/** How the meeting rooms are laid out: down the right-hand wall, then along the front. */
interface Plan {
  W: number;
  D: number;
  right: number;
  front: number;
}

const bathroomWidth = (stalls: number) => stalls ? 5.6 + stalls * 2 : 0;

/** The back wall's essentials must fit, whatever else does. */
function minWidth(options: LayoutOptions): number {
  const corner = options.season === "christmas" || options.season === "halloween" ? 1.3 : 0;
  return Math.ceil(0.4 + corner + 1.9 + 2.5 + 3.5 + 0.4 + bathroomWidth(Math.max(1, options.stalls ?? 0)) + (options.reception ? 3.0 : 0) + 2.6 + 0.3 + serverWidth(options));
}

/**
 * Shelf-pack the team pods into floors of increasing width, fit the meeting
 * rooms on round them, and keep the smallest result. Rooms go down the
 * right-hand wall; only when that would make the office very long do some go
 * round the corner along the front. W and D are the main room's.
 */
function pack(blocks: Block[], rooms: number, options: LayoutOptions, kitchenWidth: number): Plan {
  const minW = minWidth(options);
  const podsMin = Math.max(8, ...blocks.map((p) => p.w));
  const totalWidth = blocks.reduce((sum, p) => sum + p.w + GAP, 0);
  let best: (Plan & { score: number; at: Point[] }) | null = null;

  for (let limit = podsMin; limit <= Math.max(podsMin, Math.min(totalWidth, 160)); limit += DESK_PITCH_X) {
    const placed: Array<{ x: number; y: number; w: number; h: number }> = [];
    let maxX = 0;
    let maxY = 0;
    for (const pod of blocks) {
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
    const podsW = blocks.length ? MARGIN_X + maxX + GAP : 0;
    const podsD = blocks.length ? MARGIN_Y + maxY + GAP : 0;
    for (let right = rooms; right >= Math.ceil(rooms / 2); right--) {
      const front = rooms - right;
      const W = Math.ceil(Math.max(minW, podsW + (right ? CORRIDOR : 0), kitchenWidth + 2 + front * ROOM_H));
      const D = Math.ceil(Math.max(10, podsD + (front ? CORRIDOR : 0), right ? ROOMS_TOP + right * ROOM_H : 0));
      // Smallest overall wins; rooms round the front only if they save a good deal.
      const TW = STUDY_W + W + (right ? ROOM_W : 0);
      const TD = SERVER_H + D + (front ? ROOM_W : 0);
      const stretch = Math.max(TW, TD) / Math.min(TW, TD);
      const score = TW + TD + front * 0.5 + Math.abs(TW - TD) * 0.05 + Math.max(0, stretch - 1.6) * 12;
      if (!best || score < best.score - 0.001) best = { W, D, right, front, score, at: placed.map((p) => [p.x, p.y]) };
    }
  }
  blocks.forEach((p, i) => {
    p.x = MARGIN_X + best!.at[i][0];
    p.y = MARGIN_Y + best!.at[i][1];
  });
  return { W: best!.W, D: best!.D, right: best!.right, front: best!.front };
}

export function buildLayout(pods: PodInput[], roomCount = 0, options: LayoutOptions = {}): Layout {
  const count = Math.max(options.stalls ?? 0, roomsFor(pods.reduce((n, pod) => n + pod.slots.filter(Boolean).length, 0)));
  options = { ...options, stalls: count };
  const season = options.season ?? null;
  const sized: SizedPod[] = pods.map((p) => {
    const n = Math.max(1, p.slots.length);
    const cols = columnsFor(n);
    return { ...p, cols, w: cols * DESK_PITCH_X + 0.2, h: Math.ceil(n / cols) * DESK_PITCH_Y + 1.3, x: 0, y: 0 };
  });
  const tables = roomsFor(options.diners ?? pods.reduce((n, p) => n + p.slots.filter(Boolean).length, 0));
  const columns = Math.max(3, Math.ceil(Math.sqrt(tables * 1.5)));
  const kitchenWidth = 2 + columns * 4;
  const depth = 3 + 4 * Math.max(1, Math.ceil(tables / columns));
  const { W, D, right, front } = pack(sized, roomCount, options, kitchenWidth);
  const items: LayoutItem[] = [];
  const solid: Rect[] = [];
  const desks: Record<string, Desk> = {};
  const spots: Spots = { coffee: [], sofa: [], shelf: [], window: [], board: [], queue: [], lobby: [], cooler: [] };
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

  // Glass walls: thin panels of at most a tile, and a solid band for pathfinding.
  const glass = (x0: number, y0: number, x1: number, y1: number) => {
    const along = y0 === y1 ? 0 : 1;
    const len = along ? y1 - y0 : x1 - x0;
    for (let s = 0; s < len - 0.001; s += 1) {
      const l = Math.min(1, len - s);
      add("glass", along ? x0 : x0 + s, along ? y0 + s : y0, undefined, { dir: along, len: Math.round(l * 100) / 100 });
    }
    solid.push(along ? [x0 - GLASS, y0, x0 + GLASS, y1] : [x0, y0 - GLASS, x1, y0 + GLASS]);
  };

  // Meeting rooms. Each is laid out in its own frame: "depth" runs in from
  // the glass with the door, "length" along the wall it stands against. Down
  // the right-hand wall depth is x; along the front wall it's y.
  const rooms: Room[] = [];
  for (let i = 0; i < roomCount; i++) {
    const onRight = i < right;
    const x = onRight ? W : W - 0.3 - (i - right + 1) * ROOM_H;
    const y = onRight ? ROOMS_TOP + i * ROOM_H : D;
    const w = onRight ? ROOM_W : ROOM_H;
    const h = onRight ? ROOM_H : ROOM_W;
    /** A point in the room's frame. */
    const at = (d: number, l: number): Point => (onRight ? [x + d, y + l] : [x + l, y + d]);
    const len = ROOM_H;
    const deep = ROOM_W;
    // Which way to face: further in, back out, along, back along.
    const IN = onRight ? 0 : 1, OUT = onRight ? 2 : 3, ALONG = onRight ? 1 : 0, BACK = onRight ? 3 : 2;

    // The glass: the door side has a gap; neighbours share a wall.
    const line = (d0: number, l0: number, d1: number, l1: number) => {
      const [ax, ay] = at(d0, l0);
      const [bx, by] = at(d1, l1);
      glass(Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by));
    };
    line(0, 0, 0, DOOR_FROM);
    line(0, DOOR_TO, 0, len);
    line(deep, 0, deep, len);
    // Each room has the wall at its start; the end of a row needs closing too.
    line(0, 0, deep, 0);
    if (onRight ? i === right - 1 : i === right) line(0, len, deep, len);

    const [tx, ty] = at(1.55, 1.1);
    add("mtable", tx, ty, onRight ? [tx, ty, tx + 1.3, ty + 2.6] : [tx, ty, tx + 2.6, ty + 1.3], onRight ? undefined : { dir: 1 });
    const places: Place[] = [];
    for (const dl of [1.75, 3.05]) {
      const near = at(1.0, dl);
      const far = at(3.4, dl);
      add("mchair", near[0], near[1], undefined, { dir: IN });
      add("mchair", far[0], far[1], undefined, { dir: OUT });
      places.push({ at: near, dir: IN, sit: true }, { at: far, dir: OUT, sit: true });
    }
    places.push(
      { at: at(2.2, 0.55), dir: ALONG, sit: false },
      { at: at(2.2, 4.25), dir: BACK, sit: false },
      { at: at(0.95, 0.65), dir: ALONG, sit: false },
      { at: at(3.45, 4.2), dir: BACK, sit: false },
    );
    const [sx, sy] = at(deep - 0.75, 0.45);
    add("screen", sx, sy, onRight ? [sx - 0.2, sy - 0.2, sx + 0.35, sy + 0.2] : [sx - 0.2, sy - 0.2, sx + 0.2, sy + 0.35], onRight ? undefined : { dir: 1 });
    const [px, py] = at(0.55, len - 0.5);
    add("plant", px, py, [px - 0.3, py - 0.3, px + 0.3, py + 0.3]);
    rooms.push({ key: `room${i + 1}`, name: `Room ${i + 1}`, x, y, w, h, places, centre: [x + w / 2, y + h / 2] });
  }

  // Your office, outside the left wall at the front (at negative x until
  // everything's moved along at the end): the red door in the shared wall,
  // solid walls cut away so you can see in, your desk facing the door, and
  // bookshelves on the wall behind you.
  const wall = (x0: number, y0: number, x1: number, y1: number, low = false, fullHeight = false) => {
    const along = y0 === y1 ? 0 : 1;
    const len = along ? y1 - y0 : x1 - x0;
    for (let s = 0; s < len - 0.001; s += 1) {
      add("wall", along ? x0 : x0 + s, along ? y0 + s : y0, undefined, { dir: along, len: Math.round(Math.min(1, len - s) * 100) / 100, ...(low ? { low } : {}), ...(fullHeight ? { fullHeight } : {}) });
    }
    solid.push(along ? [x0 - 0.2, y0, x0 + 0.05, y1] : [x0, y0 - 0.2, x1, y0 + 0.05]);
  };
  const S0 = -STUDY_W;
  const SY = D - STUDY_H;
  wall(S0, D, 0, D);
  wall(0, SY, 0, SY + STUDY_DOOR[0]);
  wall(0, SY + STUDY_DOOR[1], 0, D);
  add("officedoor", 0, SY + STUDY_DOOR[0], undefined, { dir: 1 });
  add("desk", S0 + 2.2, SY + 1.35, [S0 + 2.2, SY + 1.35, S0 + 3.15, SY + 3.15], { agent: OWNER_ID });
  const doorY = SY + (STUDY_DOOR[0] + STUDY_DOOR[1]) / 2;
  const door: Point = [0, doorY];
  const study: Study = {
    key: "study", name: "Your office", x: S0, y: SY, w: STUDY_W, h: STUDY_H, seat: [S0 + 1.5, SY + 2.25],
    outside: [0.7, doorY], inside: [-0.7, doorY], beside: [S0 + 1.55, SY + 3.5],
  };
  for (const y of [0.35, 1.65, 2.95]) add("shelf", S0 + 0.08, SY + y, [S0 + 0.08, SY + y, S0 + 0.6, SY + y + 1.3]);
  add("plant", -0.55, SY + 0.55, [-0.85, SY + 0.25, -0.25, SY + 0.85]);

  // Reserve the left end of the near edge before packing the meeting wing.
  // A continuous low partition leaves exactly one route into the kitchen.
  const K = 1;
  const entrance = K + 11.5;
  wall(K, D, entrance, D, true);
  wall(entrance + 1.4, D, K + kitchenWidth, D, true);
  wall(K, D, K, D + depth, true);
  wall(K + kitchenWidth, D, K + kitchenWidth, D + depth, true);
  wall(K, D + depth, K + kitchenWidth, D + depth, true);
  add("kitchendoor", entrance, D);
  const food: Point[] = [];
  for (let i = 0; i < 2; i++) {
    const x = K + .2 + i * 1.3;
    add("drinks", x, D + .15, [x, D + .15, x + 1.3, D + 1.05]);
    const y = D + 1.05 + i * 1.3;
    add("fridge", K + .2, y, [K + .2, y, K + 1.1, y + 1.3]);
    food.push([K + 1.75, y + .65]);
  }
  add("microwave", K + .2, D + 3.65, [K + .2, D + 3.65, K + 1.1, D + 4.95]);
  food.push([K + 1.75, D + 4.3]);
  for (let i = 0; i < 6; i++) {
    const x = K + 2.8 + i * 1.3;
    add("counter", x, D + .15, [x, D + .15, x + 1.3, D + 1.05], { upgrade: i });
  }
  const seats: Place[] = [];
  for (let i = 0; i < tables; i++) {
    const row = Math.floor(i / columns);
    const inRow = Math.min(columns, tables - row * columns);
    const x = K + 2 + (columns - inRow) * 2 + (i % columns) * 4 + 1.35;
    const y = D + 3.15 + row * 4;
    add("dining", x, y, [x, y, x + 1.3, y + 2.6]);
    for (const dy of [.65, 1.95]) {
      for (const dir of [0, 2]) {
        const at: Point = [x + (dir ? 1.85 : -.55), y + dy];
        add("mchair", ...at, undefined, { dir });
        seats.push({ at, dir, sit: true });
      }
    }
  }

  // The door opens onto a clear side aisle connecting both rows of racks.
  const width = serverWidth(options);
  const R0 = W - width;
  wall(R0, 0, R0 + SERVER_DOOR[0], 0, true);
  wall(R0 + SERVER_DOOR[1], 0, W, 0, true);
  wall(W, -SERVER_H, W, 0, true);
  add("serverdoor", R0 + SERVER_DOOR[0], 0);
  const servers: ServerRoom = { key: "servers", name: "Server room", x: R0, y: -SERVER_H, w: width, h: SERVER_H, spots: [] };
  for (const y of [-SERVER_H + 0.5, -2.5]) {
    for (let col = 0; col < rackColumns(options); col++) {
      const x = R0 + 2 + col * 2;
      add("rack", x, y, [x, y, x + 0.75, y + 0.8], { rack: servers.spots.length });
      servers.spots.push([x + 0.4, y + 1.45]);
    }
  }

  // Seasonal dressing in the back corner: a Christmas tree, or a heap of pumpkins.
  const corner = season === "christmas" || season === "halloween";
  if (season === "christmas") add("xmastree", 0.95, 0.8, [0.45, 0.3, 1.45, 1.3]);
  if (season === "halloween") add("pumpkins", 0.85, 0.7, [0.45, 0.3, 1.25, 1.1]);

  // Back wall: the kitchen and board from the left, reception and the lift
  // at the far right, and decoration in between until the wall is full.
  let lift = 0;
  let reception: Reception | null = null;
  let cursor = 0.4 + (corner ? 1.3 : 0);
  const backWall: Record<string, [number, (x: number) => void]> = {
    coffee: [2.5, (x) => {
      add("coffee", x, 0.1, [x, 0.1, x + 2.15, 0.85]);
      spots.coffee.push([x + 0.6, 1.25], [x + 1.4, 1.25]);
    }],
    board: [3.5, (x) => {
      add("board", x, 0);
      for (const dx of [0.6, 1.5, 2.4]) spots.board.push([x + dx, 0.8]);
    }],
    lift: [2.6, (x) => {
      add("lift", x, 0);
      lift = x + 0.85;
    }],
    // A counter out from the wall, the manager behind it and visitors in front.
    reception: [3.0, (x) => {
      add("reception", x + 0.4, 1.35, [x + 0.4, 1.35, x + 2.6, 1.85]);
      reception = { seat: [x + 1.5, 0.75], front: [[x + 1.5, 2.4], [x + 0.8, 2.45], [x + 2.2, 2.45]] };
    }],
    cooler: [1.9, (x) => {
      add("cooler", x + 0.6, 0.2, [x + 0.35, 0.2, x + 0.95, 0.75]);
      spots.cooler.push([x + 0.25, 1.25], [x + 1.05, 1.35], [x + 1.6, 1.0]);
    }],
    plant: [0.9, (x) => add("plant", x + 0.4, 0.45, [x + 0.1, 0.15, x + 0.7, 0.75])],
  };
  for (const k of ["cooler", "coffee", "board"]) {
    backWall[k][1](cursor);
    cursor += backWall[k][0];
  }
  // The way in, at the far end, just before the server room.
  let end = R0 - 0.3 - backWall.lift[0];
  backWall.lift[1](end);
  if (options.reception) {
    end -= backWall.reception[0];
    backWall.reception[1](end);
  }
  // Keep the WC doorway just before reception. Grow the row of stalls to its left.
  const wcWidth = bathroomWidth(count);
  const wcX = end - wcWidth;
  const stalls: Point[] = [];
  const sinks: Point[] = [];
  if (count) {
    const entrance = end - 2.1;
    wall(wcX, 0, entrance, 0, false, true);
    wall(entrance + 1.4, 0, end, 0, false, true);
    wall(end, -SERVER_H, end, 0, false, true);
    add("wcdoor", entrance, 0);
    for (let i = 0; i < 2; i++) {
      const x = wcX + 0.25 + i * 1.6;
      add("sink", x, -SERVER_H + 0.1, [x, -SERVER_H, x + 1.45, -SERVER_H + 0.95]);
      sinks.push([x + 0.72, -SERVER_H + 1.4]);
    }
    for (let i = 0; i < count; i++) {
      const x = wcX + 3.6 + i * 2;
      const y = -SERVER_H + 1.8;
      add("stall", x, y, undefined, { stall: i });
      // Solid partitions, with an opening centred on the door.
      for (const edge of [x, x + 2]) {
        solid.push([edge - 0.06, -SERVER_H, edge + 0.06, y], [edge - 0.3, y - 0.1, edge + 0.3, y]);
      }
      stalls.push([x + 1, y - 0.85]);
    }
  }
  const mainW = wcX - 0.3;
  const backDecor = ["plant", "board", "coffee", "plant", "board", "plant"];
  for (let n = 0; n < 200; ) {
    const k = backDecor[n++ % backDecor.length];
    if (cursor + backWall[k][0] > mainW - 0.2) {
      if ((n > backDecor.length && cursor + 1.1 > mainW - 0.2) || n % backDecor.length === 0) break;
      continue;
    }
    backWall[k][1](cursor);
    cursor += backWall[k][0];
  }
  // Agents waiting on you queue outside your door, then back up the walkway by the left wall.
  spots.queue.push([0.8, doorY]);
  for (let i = 1; i < 10; i++) spots.queue.push([1.95, doorY - 0.2 - i * 0.8]);
  for (let i = 0; i < 6; i++) spots.lobby.push([Math.min(lift - 1.6 + i * 0.65, W - 0.4), 2.7]);

  // Left wall, from the back corner to your office.
  const leftEnd = SY - 0.2;
  let along = corner ? 1.6 : 0.4;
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
    if (along + leftWall[k][0] > leftEnd) {
      if (n % leftDecor.length === 0) break;
      continue;
    }
    leftWall[k][1](along);
    along += leftWall[k][0];
  }

  add("plant", W - 0.5, D - 0.5, [W - 0.8, D - 0.8, W - 0.2, D - 0.2]);
  add("catbed", 1.9, 0.4 + (corner ? 1.3 : 0));

  // The floor and the tall outer walls (the server room's and your office's
  // back walls carry on the main room's).
  const areas: AreaView[] = [
    { kind: "kitchen", x: K, y: D, w: kitchenWidth, h: depth },
    { kind: "hall", x: 0, y: 0, w: W, h: D },
    { kind: "study", x: S0, y: SY, w: STUDY_W, h: STUDY_H },
    ...(count ? [{ kind: "bathroom" as const, x: wcX, y: -SERVER_H, w: wcWidth, h: SERVER_H }] : []),
    { kind: "server", x: R0, y: -SERVER_H, w: width, h: SERVER_H },
    ...rooms.map(({ x, y, w, h }): AreaView => ({ kind: "meeting", x, y, w, h })),
  ];
  const walls: Array<[number, number, number, number]> = [
    ...(count ? [[0, 0, wcX, 0], [wcX, -SERVER_H, wcX, 0], [wcX, -SERVER_H, end, -SERVER_H], [end, 0, R0, 0]] as Rect[] : [[0, 0, R0, 0] as Rect]),
    [R0, -SERVER_H, W, -SERVER_H], [R0, -SERVER_H, R0, 0], [0, 0, 0, SY], [S0, SY, 0, SY], [S0, SY, S0, D],
  ];

  // Move everything along so your office starts at x = 0 and the server room at y = 0.
  const O = STUDY_W;
  const OY = SERVER_H;
  const mv = (p: Point) => void ((p[0] += O), (p[1] += OY));
  for (const it of items) (it.x += O), (it.y += OY);
  for (const r of solid) (r[0] += O), (r[2] += O), (r[1] += OY), (r[3] += OY);
  for (const d of Object.values(desks)) mv(d.seat), mv(d.side);
  for (const list of Object.values(spots)) list.forEach(mv);
  for (const r of [...rooms, study, servers] as RoomView[]) (r.x += O), (r.y += OY);
  for (const r of rooms) r.places.forEach((pl) => mv(pl.at)), mv(r.centre);
  [study.seat, study.outside, study.inside, study.beside, door].forEach(mv);
  servers.spots.forEach(mv);
  seats.forEach(s => mv(s.at));
  food.forEach(mv);
  stalls.forEach(mv);
  sinks.forEach(mv);
  if (reception) mv((reception as Reception).seat), (reception as Reception).front.forEach(mv);
  for (const a of areas) (a.x += O), (a.y += OY);
  for (const w of walls) (w[0] += O), (w[2] += O), (w[1] += OY), (w[3] += OY);
  const pod = sized.map(({ key, name, slots, x, y, w, h }): PodView => ({ key, name, members: slots.filter((id): id is string => !!id), x: x + O, y: y + OY, w, h }));

  return {
    W: Math.ceil(O + W + (right ? ROOM_W : 0)), D: OY + D + Math.max(depth, front ? ROOM_W : 0), seats, food, items, solid, desks, spots, stalls, sinks, lift: [lift + O, 0.6 + OY], door,
    cat: [2.35 + O, 0.8 + OY + (corner ? 1.3 : 0)], pods: pod, rooms, study, servers, reception, areas, walls,
    ...(season ? { season } : {}),
  };
}

/** The part of the layout clients need. */
export function layoutView({ W, D, items, pods, rooms, study, servers, door, areas, walls, season }: Layout): LayoutView {
  const room = ({ key, name, x, y, w, h }: RoomView): RoomView => ({ key, name, x, y, w, h });
  return { W, D, items, pods, rooms: rooms.map(room), study: room(study), servers: room(servers), door, areas, walls, ...(season ? { season } : {}) };
}
