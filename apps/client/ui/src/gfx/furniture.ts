/** Furniture sprites and the static floor (planks, rugs, walls, wall art). */
import { fridge, microwave, drinks, dining } from "./kitchen.ts";
import { standard, type DeskStyle, hasPerk, PERKS, type ItemKind, type LayoutView, type PerkId } from "@agent-office/protocol";
import { box, canvas, ctx2d, faceX, faceY, fillPoly, iso, sprite, top, type Ctx, type Sprite } from "./iso.ts";

/** Floor footprint [x0, y0, x1, y1] relative to the item's position, for depth sorting. */
export const FOOTPRINTS: Partial<Record<ItemKind, [number, number, number, number]>> = {
  desk: [0, 0, 0.95, 1.8],
  coffee: [0, 0, 2.15, 0.75],
  shelf: [0, 0, 0.5, 1.3],
  sofa: [0, 0, 0.5, 2.6],
  lamp: [-0.2, -0.2, 0.2, 0.2],
  rack: [0, 0, 0.75, 0.8],
  plant: [-0.3, -0.3, 0.3, 0.3],
  catbed: [0, 0, 0.1, 0.1],
  dining: [0,0,1.3,2.6],
  kitchendoor: [0,-.06,1.4,.02],
  counter: [0,0,1.3,.9],
  drinks: [0,0,1.3,.9],
  fridge: [0,0,.9,1.3],
  microwave: [0,0,.9,1.3],
  mtable: [0, 0, 1.3, 2.6],
  mchair: [-0.3, -0.3, 0.3, 0.3],
  screen: [-0.2, -0.2, 0.2, 0.2],
  glass: [0, 0, 0, 0], // set per panel: see glassFootprint
  wall: [0, 0, 0, 0], // likewise
  officedoor: [0, -0.06, 1.4, 0.02],
  wcdoor: [0, -0.06, 1.4, 0.02],
  stall: [0, -1.8, 2, 0],
  sink: [0, 0, 1.45, 0.85],
  serverdoor: [0, -0.06, 1.4, 0.02],
  reception: [0, 0, 2.2, 0.5],
  cooler: [-0.25, -0.25, 0.25, 0.25],
  xmastree: [-0.5, -0.5, 0.5, 0.5],
  pumpkins: [-0.4, -0.4, 0.4, 0.4],
};

/** An item's footprint: glass panels and turned tables run the other way. */
export function footprintFor(k: ItemKind, dir = 0, len = 1): [number, number, number, number] | undefined {
  if (k === "glass") return glassFootprint(dir, len);
  if (k === "wall") return dir ? [-0.16, 0, 0.02, len] : [0, -0.16, len, 0.02];
  if (k === "mtable" && dir === 1) return [0, 0, 2.6, 1.3];
  // A door in a wall along y, hinged at its back end, swings into the room behind it.
  if (k === "officedoor" && dir === 1) return [-1.2, 0, 0.02, 0.12];
  return FOOTPRINTS[k];
}

/** A glass panel's footprint: thin, along x (dir 0) or y (dir 1). */
export const glassFootprint = (dir = 0, len = 1): [number, number, number, number] =>
  dir ? [-0.04, 0, 0.04, len] : [0, -0.04, len, 0.04];

const GLASS_H = 30;

/**
 * Your office's walls: like the outer walls (teal wainscot, a rail, cream
 * above), but cut away at this height so you can see in.
 */
export const OFFICE_WALL_H = 40;

/** How high the server room's walls are cut away: about knee height. */
export const LOW_WALL_H = 14;

/**
 * A section of wall, `len` tiles along x (dir 0) or y (dir 1): head height,
 * or knee height (`low`), where it's just the wainscot under a rail.
 */
export const wallSprite = (dir = 0, len = 1, low = false, fullHeight = false) =>
  sprite(`wall${fullHeight ? "full" : ""}${dir}|${len}${low ? "_" : ""}`, (c) => {
    const H = fullHeight ? 66 : low ? LOW_WALL_H : OFFICE_WALL_H;
    const panel = low ? H - 3 : 22;
    const rail = low ? H : 24;
    if (dir) {
      box(c, -0.16, 0, 0, 0.16, len, H, low ? "#7a4a30" : "#a98a63", "#efd8ab", "#d9bd8e");
      faceX(c, 0, 0, len, 0, panel, "#4d8481");
      for (let y = 0.5; y < len; y += 0.5) faceX(c, 0, y, y + 0.07, 0, panel - 1, "#44777a");
      faceX(c, 0, 0, len, panel - 1, rail, "#7a4a30");
      faceX(c, 0, 0, len, 0, 3, "#6b4029");
    } else {
      if (fullHeight) {
        // Flush with the hall wall, with no exposed end cap between sections.
        faceY(c, 0, 0, len, 0, H, "#efd8ab");
        top(c, 0, -0.16, len, 0.16, H, "#a98a63");
      } else box(c, 0, -0.16, 0, len, 0.16, H, low ? "#8f5a38" : "#a98a63", "#efd8ab", "#d9bd8e");
      faceY(c, 0, 0, len, 0, panel, "#5e9a94");
      for (let x = 0.5; x < len; x += 0.5) faceY(c, 0, x, x + 0.07, 0, panel - 1, "#528b87");
      faceY(c, 0, 0, len, panel - 1, rail, "#8f5a38");
      faceY(c, 0, 0, len, 0, 3, "#7d4d31");
    }
  });

/** Only the top rail of the shared wall shows beside the lift roof. */
export const wcSideSprite = (len = 1) =>
  sprite(`wc-side|${len}`, c => top(c, -0.16, 0, 0.16, len, 66, "#a98a63"));

/** A flush metal roof spans the shaft between the WC and server room.
 * Keep it on the wall tops, outside the walkable floor. */
export function liftRoof(layout: LayoutView): Sprite | null {
  const lift = layout.items.find(it => it.k === "lift");
  const wc = layout.areas?.find(a => a.kind === "bathroom");
  const server = layout.servers;
  if (!lift || !server) return null;
  const x = wc ? wc.x + wc.w : lift.x;
  const y = server.y - 0.3;
  const width = server.x - 0.3 - x;
  const depth = lift.y - 0.3 - y;
  if (width <= 0 || depth <= 0) return null;
  const roof = sprite(`lift-roof|${width}|${depth}`, c => {
    // Cap the adjoining walls as well so the stair-stepped edges meet.
    top(c, -0.16, 0, width + 0.46, depth + 0.3, 66, "#a98a63");
    top(c, 0, 0, width, depth, 66, "#535b65");
    top(c, 0.09, 0.09, width - 0.18, depth - 0.18, 66, "#bac1c6");
    top(c, 0.19, 0.19, width - 0.3, depth - 0.3, 66, "#949ca5");
    for (let i = 1; i < 3; i++) {
      const seam = i * depth / 3;
      top(c, 0.18, seam, width - 0.32, 0.08, 66, "#747d87");
      top(c, 0.18, seam + 0.08, width - 0.32, 0.07, 66, "#b1b8bf");
    }
    // Recessed ventilation grille.
    top(c, width - 1.85, 0.5, 1.4, 1.04, 66, "#c6cbd0");
    top(c, width - 1.85, 0.5, 1.33, 0.96, 66, "#58616d");
    for (let i = 0; i < 4; i++) top(c, width - 1.76, 0.6 + i * 0.21, 1.15, 0.1, 66, "#9ca6af");
  });
  const [sx, sy] = iso(x, y);
  return { img: roof.img, x: Math.round(sx) + roof.x, y: Math.round(sy) + roof.y };
}

/** The red door into your office, in its front wall; a wreath on it at Christmas. */
export const officeDoorSprite = (christmas = false) =>
  sprite(`officedoor${christmas ? "*" : ""}`, (c) => {
    const H = OFFICE_WALL_H;
    top(c, 0, -0.16, 1.4, 0.16, H, "#a98a63");
    faceY(c, 0, 0, 1.4, 0, H, "#7a4a30");
    faceY(c, 0, 0.1, 1.3, 0, H, "#c93f26");
    faceY(c, 0, 0.28, 1.12, 22, 36, "#f7d98a");
    faceY(c, 0, 0.28, 1.12, 4, 17, "#a93420");
    faceY(c, 0, 1.06, 1.2, 18, 21, "#ffd35a");
    faceY(c, 0, 0.45, 0.95, 28, 32, "#38241d");
    faceY(c, 0, 0.55, 0.85, 29, 30, "#f7d98a");
    if (christmas) {
      faceY(c, 0, 0.45, 0.95, 24, 37, "#2f6b45");
      faceY(c, 0, 0.57, 0.83, 27, 34, "#c93f26");
      faceY(c, 0, 0.63, 0.77, 20, 25, "#c93f26");
    }
  });

/** A glass panel from the anchor, `len` tiles along x (dir 0) or y (dir 1): frame, tinted pane and a highlight. */
export const glassSprite = (dir = 0, len = 1) =>
  sprite(`glass${dir}|${len}`, (c) => {
    const pane = "rgba(186, 226, 240, 0.30)";
    const frame = "#5d6b78";
    if (dir) {
      faceX(c, 0, 0, len, 0, GLASS_H, pane);
      faceX(c, 0, 0, len, 0, 2, frame);
      faceX(c, 0, 0, len, GLASS_H - 2, GLASS_H, frame);
      faceX(c, 0, 0, 0.05, 0, GLASS_H, frame);
      faceX(c, 0, len * 0.2, len * 0.45, 8, 24, "rgba(255, 255, 255, 0.22)");
      top(c, -0.04, 0, 0.08, len, GLASS_H, "#7d8c99");
    } else {
      faceY(c, 0, 0, len, 0, GLASS_H, pane);
      faceY(c, 0, 0, len, 0, 2, frame);
      faceY(c, 0, 0, len, GLASS_H - 2, GLASS_H, frame);
      faceY(c, 0, 0, 0.05, 0, GLASS_H, frame);
      faceY(c, 0, len * 0.2, len * 0.45, 8, 24, "rgba(255, 255, 255, 0.22)");
      top(c, 0, -0.04, len, 0.08, GLASS_H, "#7d8c99");
    }
  });

/** Draws boxes and faces with x and y swapped, for things turned a quarter. */
function turn(c: Ctx, turned: boolean) {
  return {
    box: (x: number, y: number, z: number, w: number, d: number, h: number, t: string, f: string, s: string) =>
      turned ? box(c, y, x, z, d, w, h, t, f, s) : box(c, x, y, z, w, d, h, t, f, s),
    /** A face at x (or, turned, at y). */
    face: (at: number, a0: number, a1: number, z0: number, z1: number, col: string) =>
      turned ? faceY(c, at, a0, a1, z0, z1, col) : faceX(c, at, a0, a1, z0, z1, col),
  };
}

const DRAW: Partial<Record<ItemKind, (c: Ctx, turned?: boolean) => void>> = {
  fridge, microwave, drinks, dining,
  sink(c) {
    // Mirror with a glint, porcelain basin, chrome mixer and soap dispenser.
    faceY(c, 0, 0.06, 1.39, 21, 48, "#3c6570");
    faceY(c, 0, 0.15, 1.3, 23, 46, "#a3d9e5");
    for (let i = 0; i < 7; i++) faceY(c, 0, 0.25 + i / 10, 0.36 + i / 10, 32 + i * 2, 36 + i * 2, "#e5faff");
    box(c, 0.12, 0, 0, 1.21, 0.72, 13, "#a5c4c4", "#578789", "#3e666e");
    box(c, 0, 0, 13, 1.45, 0.85, 3, "#fffced", "#d8ece8", "#a6c9d0");
    top(c, 0.24, 0.22, 0.95, 0.48, 16, "#7ca9b5");
    top(c, 0.35, 0.32, 0.73, 0.32, 16, "#c6e4e8");
    box(c, 0.64, 0.1, 16, 0.14, 0.12, 5, "#e7fafa", "#6c8898", "#455c67");
    box(c, 0.64, 0.1, 20, 0.14, 0.36, 2, "#efffff", "#90adb7", "#628594");
    box(c, 1.18, 0.12, 16, 0.17, 0.18, 4, "#fff8cb", "#faaf74", "#ce8056");
  },
  stall(c) {
    // Open above, with thin opaque partitions and a head rail over the door.
    box(c, 0, -1.8, 0, 2, 0.09, 44, "#d5e8db", "#538589", "#446975");
    for (const x of [0, 1.91]) {
      box(c, x, -1.8, 0, 0.09, 1.8, 44, "#d5e8db", "#75a6a6", "#446975");
    }
    for (const x of [0, 1.7]) faceY(c, 0, x, x + 0.3, 0, 44, "#75a6a6");
    box(c, 0, -0.1, 40, 2, 0.1, 4, "#d5e8db", "#97c1bd", "#446975");
  },
  coffee(c) {
    box(c, 0, 0, 0, 2.15, 0.75, 14, "#f3e3c2", "#9a5f3b", "#7a4a30");
    for (const x of [0.15, 0.85, 1.55]) faceY(c, 0.75, x, x + 0.5, 2, 11, "#b27248");
    box(c, 0.25, 0.1, 14, 0.6, 0.5, 15, "#5b5560", "#443f4a", "#332f38");
    faceY(c, 0.6, 0.33, 0.77, 17, 23, "#1f1b22");
    faceY(c, 0.6, 0.37, 0.45, 25, 27, "#ff5a3c");
    faceY(c, 0.6, 0.55, 0.63, 25, 27, "#ffd35a");
    for (const [x, col] of [[1.15, "#c93f26"], [1.45, "#fff"], [1.75, "#f0c24a"]] as const) box(c, x, 0.3, 14, 0.17, 0.17, 4, col, col, "#b59a78");
  },
  shelf(c) {
    box(c, 0, 0, 0, 0.5, 1.3, 46, "#a96a42", "#8f5a38", "#5b3524");
    const books = ["#c93f26", "#f0c24a", "#39696b", "#f3e3c2", "#8c6bb1", "#e08a2e", "#4b9a62"];
    for (let s = 0; s < 4; s++) {
      faceX(c, 0.5, 0.08, 1.22, 3 + s * 11, 12 + s * 11, "#3d241a");
      for (let b = 0; b < 9; b++) {
        if ((s * 5 + b * 3) % 8) faceX(c, 0.5, 0.1 + b * 0.12, 0.2 + b * 0.12, 3 + s * 11, 9 + s * 11 + ((b * s) % 3), books[(s * 3 + b * 2) % 7]);
      }
    }
  },
  sofa(c) {
    box(c, 0, 0, 0, 0.3, 2.6, 20, "#e08f55", "#c8703c", "#c8703c");
    box(c, 0, 0, 0, 1.1, 0.25, 13, "#e08f55", "#c8703c", "#b05d2f");
    box(c, 0.3, 0.25, 0, 0.8, 2.1, 8, "#eda169", "#c8703c", "#b05d2f");
    faceX(c, 1.1, 1.28, 1.32, 0, 8, "#8d4722");
    box(c, 0.32, 0.3, 8, 0.18, 0.6, 7, "#f0c24a", "#cc9b2b", "#cc9b2b");
    box(c, 0, 2.35, 0, 1.1, 0.25, 13, "#e08f55", "#c8703c", "#b05d2f");
  },
  lamp(c) {
    box(c, -0.15, -0.15, 0, 0.3, 0.3, 2, "#38241d", "#38241d", "#241612");
    box(c, -0.03, -0.03, 2, 0.07, 0.07, 34, "#38241d", "#38241d", "#241612");
    box(c, -0.25, -0.25, 34, 0.5, 0.5, 11, "#fff0bd", "#f7d98a", "#e9c069");
  },
  rack(c) {
    box(c, 0, 0, 0, 0.75, 0.8, 40, "#5b5560", "#443f4a", "#332f38");
    for (let i = 0; i < 5; i++) faceY(c, 0.8, 0.08, 0.68, 3 + i * 7, 8 + i * 7, "#262229");
  },
  mtable(c, turned = false) {
    // Pedestal legs, then a pale top with a dark edge, laptops and a jug of water.
    const t = turn(c, turned);
    t.box(0.45, 0.4, 0, 0.4, 0.3, 11, "#5b5560", "#443f4a", "#332f38");
    t.box(0.45, 1.9, 0, 0.4, 0.3, 11, "#5b5560", "#443f4a", "#332f38");
    t.box(0, 0, 11, 1.3, 2.6, 2, "#efe6d6", "#9a8f80", "#7d7366");
    for (const [x, y] of [[0.12, 0.5], [0.12, 1.8], [0.9, 0.5], [0.9, 1.8]] as const) t.box(x, y, 13, 0.28, 0.4, 1, "#c9ccd3", "#8f939c", "#73777f");
    t.box(0.55, 1.2, 13, 0.2, 0.2, 5, "#bfe6f2", "#8fc9db", "#6fb0c4");
  },
  screen(c, turned = false) {
    // A big screen on a stand, facing into the room.
    const t = turn(c, turned);
    t.box(-0.18, -0.12, 0, 0.36, 0.24, 2, "#332f38", "#241f29", "#241f29");
    t.box(-0.04, -0.04, 2, 0.08, 0.08, 18, "#443f4a", "#332f38", "#241f29");
    t.box(-0.06, -0.6, 18, 0.1, 1.2, 16, "#332f38", "#2b5a5c", "#241f29");
    t.face(0.04, -0.5, 0.5, 20, 32, "#3d7b7c");
    t.face(0.04, -0.4, -0.05, 26, 30, "#f0c24a");
    t.face(0.04, 0.05, 0.4, 22, 27, "#9fe0dd");
  },
  reception(c) {
    // A counter with a teal front, a brass bell, and the manager's screen facing them.
    box(c, 0, 0, 0, 2.2, 0.5, 17, "#efe6d6", "#39696b", "#2b5a5c");
    faceY(c, 0.5, 0.1, 2.1, 10, 12, "#e0b45a");
    box(c, 0.25, 0.05, 17, 0.55, 0.25, 9, "#443f4a", "#332f38", "#241f29");
    box(c, 1.35, 0.2, 17, 0.2, 0.2, 2, "#ffd35a", "#cc9b2b", "#a87c1c");
    box(c, 1.85, 0.12, 17, 0.2, 0.2, 5, "#4b9a62", "#c8955a", "#a6743f");
  },
  cooler(c) {
    box(c, -0.25, -0.25, 0, 0.5, 0.5, 15, "#f3f1ec", "#dcd8cf", "#c4bfb3");
    faceY(c, 0.25, -0.12, 0.12, 9, 12, "#3b8fc2");
    box(c, -0.18, -0.18, 15, 0.36, 0.36, 12, "rgba(160,210,240,.85)", "rgba(110,180,225,.8)", "rgba(90,160,210,.8)");
    box(c, -0.08, -0.08, 27, 0.16, 0.16, 2, "#3b8fc2", "#2f7aa8", "#2f7aa8");
  },
  xmastree(c) {
    // Presents, a pot, three tiers of tree and a star; the lights twinkle live.
    box(c, -0.5, 0.1, 0, 0.35, 0.35, 6, "#c93f26", "#a93420", "#8a2a1a");
    box(c, 0.2, 0.2, 0, 0.3, 0.3, 5, "#3b8fc2", "#2f7aa8", "#256590");
    box(c, -0.1, 0.35, 0, 0.25, 0.25, 4, "#f0c24a", "#cc9b2b", "#a87c1c");
    box(c, -0.15, -0.15, 0, 0.3, 0.3, 7, "#8f5a38", "#7a4a30", "#5f3826");
    const [cx, cy] = iso(0, 0, 0);
    const tier = (z: number, w: number, h: number, col: string) =>
      fillPoly(c, [[cx - w, cy - z], [cx + w, cy - z], [cx, cy - z - h]], col);
    tier(6, 20, 22, "#2f6b45");
    tier(18, 16, 20, "#3a7d52");
    tier(30, 11, 18, "#4b9a62");
    for (const [dx, dz, col] of [[-8, 12, "#c93f26"], [6, 15, "#f0c24a"], [-3, 24, "#3b8fc2"], [5, 30, "#c93f26"], [-4, 36, "#f0c24a"]] as const) {
      c.fillStyle = col;
      c.fillRect(cx + dx, cy - dz, 3, 3);
    }
    c.fillStyle = "#ffd35a";
    c.fillRect(cx - 2, cy - 51, 5, 5);
    c.fillRect(cx - 1, cy - 53, 3, 9);
    c.fillRect(cx - 4, cy - 49, 9, 1);
  },
  pumpkins(c) {
    const [cx, cy] = iso(0, 0, 0);
    const pumpkin = (dx: number, dy: number, r: number, face: boolean) => {
      c.fillStyle = "#b85a12";
      c.fillRect(cx + dx - r, cy + dy - r * 1.4, r * 2, r * 1.4);
      c.fillStyle = "#e07a1e";
      c.fillRect(cx + dx - r + 1, cy + dy - r * 1.4 + 1, r * 2 - 2, r * 1.4 - 2);
      c.fillStyle = "#c9661a";
      c.fillRect(cx + dx - 1, cy + dy - r * 1.4 + 1, 2, r * 1.4 - 2);
      c.fillStyle = "#4b6b2a";
      c.fillRect(cx + dx - 1, cy + dy - r * 1.4 - 3, 2, 3);
      if (face) {
        c.fillStyle = "#ffd35a";
        c.fillRect(cx + dx - 4, cy + dy - r, 2, 2);
        c.fillRect(cx + dx + 2, cy + dy - r, 2, 2);
        c.fillRect(cx + dx - 3, cy + dy - r + 4, 6, 2);
      }
    };
    pumpkin(-6, -2, 6, false);
    pumpkin(7, 0, 5, false);
    pumpkin(0, 4, 8, true);
  },
  catbed(c) {
    box(c, 0, 0, 0, 0.9, 0.8, 4, "#8c6bb1", "#6c4f8f", "#573f75");
    top(c, 0.15, 0.15, 0.6, 0.5, 4, "#b99ad6");
  },
};

function drawPlant(c: Ctx, scale: number): void {
  box(c, -0.25, -0.25, 0, 0.5, 0.5, 9, "#5a3a2a", "#d9683f", "#b24c2b");
  const [sx, sy] = iso(0, 0, 9);
  const leaves: Array<[number, number, number, number, string]> = [
    [0, -6, 7, 9, "#2f6b45"], [-6, -9, 5, 8, "#3b8253"], [6, -10, 5, 8, "#2f6b45"],
    [0, -16, 6, 10, "#4b9a62"], [-4, -20, 4, 7, "#63b374"], [4, -18, 4, 7, "#4b9a62"],
  ];
  for (const [dx, dy, w, h, col] of leaves) {
    fillPoly(c, [
      [sx + dx * scale, sy + (dy - h) * scale],
      [sx + (dx + w) * scale, sy + dy * scale],
      [sx + dx * scale, sy + (dy + h * 0.5) * scale],
      [sx + (dx - w) * scale, sy + dy * scale],
    ], col);
  }
}

export function furnitureSprite(kind: ItemKind, x = 0, y = 0, dir = 0): Sprite | null {
  if (kind === "plant") {
    const scale = [0.7, 0.85, 1][Math.abs(Math.round(x * 7 + y * 3)) % 3];
    return sprite("plant" + scale, (c) => drawPlant(c, scale));
  }
  const draw = DRAW[kind];
  const turned = dir === 1 && (kind === "mtable" || kind === "screen");
  return draw ? sprite(kind + (turned ? "'" : ""), (c) => draw(c, turned)) : null;
}

/** Desk colours when nobody sits there. */
export const EMPTY_DESK: [string, string] = ["#8f5a38", "#6b4029"];

/** Desk finishes; upgraded at "walnut" and "gold" (see PERKS in the protocol). */
const WOOD = {
  pine: { top: ["#e0ac72", "#b27a48", "#93603a"], leg: ["#a96a42", "#8f5a38", "#6b4029"] },
  walnut: { top: ["#8a5a3c", "#6b432b", "#56351f"], leg: ["#5b3524", "#4a2b1c", "#3a2116"] },
} as const;

/**
 * A desk: legs, a modesty panel in its owner's shirt colour, and the top.
 * Higher levels get a walnut finish, a glowing keyboard and gold trim.
 */
export const deskSprite = (panel: string, panelShade: string, level = 1) => {
  const walnut = hasPerk(level, "walnut");
  const gold = hasPerk(level, "gold");
  const glow = hasPerk(level, "keyboard");
  const owned = panel !== EMPTY_DESK[0];
  return sprite(`desk${panel}${panelShade}${walnut ? "w" : ""}${gold ? "g" : ""}${glow && owned ? "k" : ""}`, (c) => {
    const { top: t, leg: l } = walnut ? WOOD.walnut : WOOD.pine;
    box(c, 0.05, 0.02, 0, 0.85, 0.1, 12, l[0], l[1], l[2]);
    box(c, 0.8, 0.1, 0, 0.1, 1.6, 12, panel, panel, panelShade);
    box(c, 0.05, 1.66, 0, 0.85, 0.1, 12, l[0], l[1], l[2]);
    box(c, 0, 0, 12, 0.95, 1.8, 2, t[0], t[1], t[2]);
    if (gold) {
      // Gold edging on the two sides you can see, and a strip along the top edge.
      faceX(c, 0.95, 0, 1.8, 12, 14, "#ffd35a");
      faceY(c, 1.8, 0, 0.95, 12, 14, "#e0ac22");
      top(c, 0.85, 0, 0.1, 1.8, 14, "#ffe08a");
      top(c, 0, 1.7, 0.95, 0.1, 14, "#ffe08a");
    }
    if (!owned) return;
    if (glow) {
      // Dark keyboard with a rainbow row.
      box(c, 0.12, 0.6, 14, 0.22, 0.6, 1, "#332f38", "#241f29", "#1b1720");
      const keys = ["#ff5a3c", "#ffd35a", "#62d39a", "#4fb6ff", "#b98aff"];
      keys.forEach((k, i) => top(c, 0.16, 0.64 + i * 0.105, 0.14, 0.09, 15.2, k));
    } else box(c, 0.12, 0.6, 14, 0.22, 0.6, 1, "#f3e3c2", "#c9ac80", "#b59a78");
  });
};

function monitor(c: Ctx, y: number, sticker: string): void {
  box(c, 0.5, y + 0.3, 14, 0.12, 0.15, 4, "#443f4a", "#443f4a", "#332f38");
  box(c, 0.5, y, 18, 0.12, 0.76, 13, "#6a6470", "#514b57", "#443f4a");
  faceX(c, 0.62, y + 0.3, y + 0.46, 23, 26, sticker);
}

const deskBadges: Record<Exclude<DeskStyle, "generalist">, [string, number[]]> = {
  coder: ["#64fbc2",[16,8,4,8,19]], analyst: ["#67ddff",[1,1,5,21,21]],
  designer: ["#ff89cc",[3,7,14,28,16]], tester: ["#b6f475",[0,1,2,20,8]],
  researcher: ["#cca3ff",[14,17,17,14,1]], ops: ["#ff975d",[31,0,31,0,31]],
  lead: ["#ffd361",[4,14,31,4,4]], writer: ["#fff3c2",[31,0,30,0,24]],
};

/** The things on an agent's desk, earned level by level. */
export const deskTopSprite = (level: number, colour: string, christmas = false, style: DeskStyle = "generalist") => {
  const has = (id: PerkId) => hasPerk(level, id);
  const earned = PERKS.filter((k) => level >= k.level).length;
  return sprite(`top${style}${earned}${colour}${christmas ? "x" : ""}`, (c) => {
    if (has("plant") && christmas) {
      // At Christmas the desk plant is a mini tree, with a star; its lights twinkle live.
      box(c, 0.66, 0.08, 14, 0.2, 0.2, 4, "#5a3a2a", "#d9683f", "#b24c2b");
      const [cx, cy] = iso(0.76, 0.18, 0);
      const tier = (z: number, w: number, h: number, col: string) =>
        fillPoly(c, [[cx - w, cy - z], [cx + w, cy - z], [cx, cy - z - h]], col);
      tier(18, 6, 7, "#2f6b45");
      tier(23, 5, 6, "#3a7d52");
      tier(27, 3.5, 6, "#4b9a62");
      c.fillStyle = "#ffd35a";
      c.fillRect(cx - 1, cy - 35, 3, 3);
    } else if (has("plant")) {
      // Front corner, clear of the screens.
      box(c, 0.66, 0.08, 14, 0.2, 0.2, 4, "#5a3a2a", "#d9683f", "#b24c2b");
      box(c, 0.6, 0.02, 18, 0.32, 0.32, 6, "#63b374", "#4b9a62", "#2f6b45");
      box(c, 0.68, 0.1, 24, 0.16, 0.16, 4, "#7cc98b", "#63b374", "#4b9a62");
    }
    if (has("lamp")) {
      box(c, 0.2, 0.1, 14, 0.2, 0.2, 2, "#38241d", "#38241d", "#241612");
      box(c, 0.28, 0.18, 16, 0.05, 0.05, 10, "#38241d", "#38241d", "#241612");
      box(c, 0.15, 0.08, 25, 0.3, 0.24, 4, "#ffe9a8", "#f0c24a", "#cc9b2b");
    }
    monitor(c, 0.5, colour);
    // The backs of the screens face the viewer. Give each team a pixel insignia
    // and put its equipment on the free edge beside the keyboard and plant.
    if (style !== "generalist") {
      const [accent, glyph] = deskBadges[style];
      faceX(c, .63, .54, 1.22, 19, 30, "#272938");
      glyph.forEach((row, i) => {
        for (let j = 0; j < 5; j++) if (row & (16 >> j))
          faceX(c, .64, .61 + j * .11, .72 + j * .11, 27 - i * 1.6, 29 - i * 1.6, accent);
      });
      const slab = (z: number, h: number, ink: string) =>
        box(c, .69, 1.14, z, .26, .58, h, ink, "#68534c", ink);
      if (style === "writer" || style === "researcher" || style === "lead") {
        const books = style === "researcher" ? 3 : style === "writer" ? 2 : 1;
        for (let i = 0; i < books; i++) {
          slab(14 + i * 3, 2, "#fff1c8");
          slab(16 + i * 3, 1, i % 2 ? "#834654" : accent);
        }
        top(c, .8, 1.2, .08, .36, 14 + books * 3, "#fff6dc");
      } else if (style === "designer") {
        slab(14, 2, "#302842");
        ["#ef5576","#ffca44","#51c7b1","#8a88ff"].forEach((ink,i) =>
          top(c,.71,1.16+i*.13,.22,.12,16,ink));
      } else if (style === "analyst") {
        [3,7,5,10].forEach((h,i) => box(c,.72,1.18+i*.13,14,.18,.11,h,"#fff2b6",accent,"#267d82"));
      } else {
        const n = style === "ops" ? 3 : style === "tester" ? 2 : 1;
        for (let i = 0; i < n; i++) {
          slab(14+i*4, 4, "#343244");
          faceX(c,.96,1.22,1.38,15+i*4,17+i*4, i === 1 ? "#ff9160" : accent);
        }
        top(c,.73,1.22,.17,.39,14+n*4,accent);
      }
    }
    if (has("screen2")) monitor(c, 1.02, colour);
    if (has("trophy")) {
      box(c, 0.12, 1.18, 14, 0.2, 0.2, 2, "#5b3524", "#5b3524", "#3a2116");
      box(c, 0.17, 1.23, 16, 0.1, 0.1, 3, "#f0c24a", "#cc9b2b", "#a87d1f");
      box(c, 0.12, 1.18, 19, 0.2, 0.2, 6, "#ffe08a", "#f0c24a", "#cc9b2b");
    }
    if (has("mug")) {
      box(c, 0.1, 1.5, 14, 0.18, 0.18, 4, "#fff", "#f3e3c2", "#c9ac80");
      faceY(c, 1.68, 0.13, 0.25, 16, 17, colour);
    }
  });
};

/** A meeting-room chair; its back is behind whoever sits facing `dir` (0 = +x, 2 = −x). */
export const meetingChairSprite = (dir = 0) =>
  sprite(`mchair${dir}`, (c) => {
    // Facing +x (0), +y (1), −x (2) or −y (3): the back is behind them.
    const t = turn(c, dir % 2 === 1);
    const back = dir >= 2 ? 0.22 : -0.32;
    t.box(-0.06, -0.06, 0, 0.12, 0.12, 6, "#332f38", "#332f38", "#241f29");
    t.box(-0.26, -0.28, 6, 0.52, 0.56, 3, "#4b9a62", "#2f6b45", "#2f6b45");
    t.box(back, -0.28, 9, 0.1, 0.56, 11, "#63b374", "#4b9a62", "#2f6b45");
  });

/** Office chair; from "chair" on, a high-backed one in the owner's colours. */
export const chairSprite = (level = 1, colour = "#5b5560", shade = "#443f4a") =>
  hasPerk(level, "chair")
    ? sprite(`chair+${colour}${shade}`, (c) => {
        box(c, -0.08, -0.08, 0, 0.16, 0.16, 6, "#332f38", "#332f38", "#241f29");
        box(c, -0.3, -0.32, 6, 0.6, 0.64, 4, colour, shade, shade);
        box(c, -0.4, -0.34, 10, 0.12, 0.68, 20, colour, shade, shade);
        box(c, -0.4, -0.3, 30, 0.12, 0.6, 3, "#f3e3c2", "#c9ac80", "#b59a78");
        box(c, -0.3, -0.38, 10, 0.5, 0.06, 6, "#332f38", "#241f29", "#241f29");
        box(c, -0.3, 0.32, 10, 0.5, 0.06, 6, "#332f38", "#241f29", "#241f29");
      })
    : sprite("chair", (c) => {
        box(c, -0.08, -0.08, 0, 0.16, 0.16, 6, "#332f38", "#332f38", "#241f29");
        box(c, -0.28, -0.3, 6, 0.56, 0.6, 3, "#5b5560", "#443f4a", "#332f38");
        box(c, -0.36, -0.3, 9, 0.1, 0.6, 13, "#6a6470", "#5b5560", "#443f4a");
      });

const RUGS = [
  ["#8f3325", "#e3b565", "#b4493a", "#c4604c"],
  ["#2b5a5c", "#e3c585", "#3d7b7c", "#529394"],
  ["#5a4076", "#dcb97a", "#785a9b", "#9073b3"],
  ["#8a6420", "#f3e3c2", "#bd8f35", "#cfa44d"],
  ["#3d5c37", "#e6cf95", "#567c4c", "#6c9561"],
  ["#2f4d74", "#e3c585", "#446a99", "#5c82b0"],
];

export interface Floor {
  img: HTMLCanvasElement;
  /** Where world (0, 0, 0) is in the image. */
  ox: number;
  oy: number;
}

/** The parts of the room that never move, drawn once per layout. */
/** The tall outer walls: segments along x (a back wall) or y (a left wall). */
type Wall = [number, number, number, number];

/** Along each wall, a face at height z0–z1: on a back wall it faces +y, on a left wall +x. */
function alongWalls(c: Ctx, walls: Wall[], z0: number, z1: number, colour: string): void {
  for (const [x0, y0, x1, y1] of walls) {
    if (y0 === y1) faceY(c, y0, x0, x1, z0, z1, colour);
    else faceX(c, x0, y0, y1, z0, z1, colour);
  }
}

/** Triangular bunting along the tops of the walls. */
function bunting(c: Ctx, walls: Wall[], colours: string[]): void {
  let i = 0;
  for (const [x0, y0, x1, y1] of walls) {
    if (y0 === y1) for (let x = x0 + 0.2; x < x1 - 0.4; x += 0.6) fillPoly(c, [iso(x, y0, 63), iso(x + 0.45, y0, 63), iso(x + 0.22, y0, 55)], colours[i++ % colours.length]);
    else for (let y = y0 + 0.2; y < y1 - 0.4; y += 0.6) fillPoly(c, [iso(x0, y, 63), iso(x0, y + 0.45, 63), iso(x0, y + 0.22, 55)], colours[i++ % colours.length]);
  }
  alongWalls(c, walls, 63, 64, "#38241d");
}

export function buildFloor({ W, D, pods, rooms = [], study, servers, items, season, areas: given, walls: givenWalls }: LayoutView, design = standard): Floor {
  const areas = given ?? [{ kind: "hall" as const, x: 0, y: 0, w: W, h: D }];
  const walls: Wall[] = givenWalls ?? [[0, 0, W, 0], [0, 0, 0, D]];
  const ox = Math.round((D + 0.5) * 16) + 4;
  const oy = 78;
  const img = canvas((W + D + 1) * 16 + 8, (W + D + 1) * 8 + 66 + 24);
  const c = ctx2d(img);
  c.translate(ox, oy);

  // The slab under each stretch of floor, then the main room's planks.
  for (const a of areas) box(c, a.x, a.y, -9, a.w, a.h, 9, "#b87b48", "#7a4a30", "#5f3826");
  const planks = {
    Oak: ["#c98d56", "#c48750", "#cf945d", "#c18249", "#b3753f"],
    Birch: ["#e7c694","#edcea5","#e6c59b","#f0d3a9","#d6af80"],
    Walnut: ["#925e49","#86523d","#95634b","#885544","#734734"],
    Slate: ["#89929a","#818c96","#939ca5","#86949c","#687786"],
    Carpet: ["#697681","#697681","#697681","#697681","#697681"],
  }[design.floor];
  const [paint, shade, trim, dark] = {
    Classic: ["#efd8ab","#c9ac80","#5e9a94","#4d8481"],
    Coastal: ["#deedf2","#b5c8d2","#547da0","#365672"],
    Sage: ["#e5e9c5","#c1c6a2","#749068","#546948"],
    Rose: ["#f7d6c9","#deb6af","#ac6971","#854b5e"],
    Midnight: ["#73718e","#56526e","#3c405d","#30344b"],
  }[design.walls];
  for (const hall of areas.filter((a) => a.kind === "hall")) {
    for (let row = 0; row < hall.h * 2; row++) {
      for (let col = 0; col <= Math.ceil(hall.w / 3); col++) {
        const offset = ((row * 7) % 5) * 0.5;
        const x0 = Math.max(0, col * 3 - offset);
        const x1 = Math.min(hall.w, col * 3 + 3 - offset);
        if (x1 > x0) top(c, hall.x + x0, hall.y + row / 2, x1 - x0, Math.min(0.5, hall.h - row / 2), 0, planks[(col * 3 + row * 5) % 4]);
      }
    }
    for (let row = 1; row < hall.h * 2; row++) {
      const a = iso(hall.x, hall.y + row / 2);
      const b = iso(hall.x + hall.w, hall.y + row / 2);
      fillPoly(c, [a, b, [b[0], b[1] + 1], [a[0], a[1] + 1]], planks[4]);
    }
  }

  for (const a of areas.filter(a => a.kind === "kitchen")) {
    top(c,a.x,a.y,a.w,a.h,0,"#b0bca9");
    for (let x=0;x<a.w;x++) for (let y=0;y<a.h;y++)
      top(c,a.x+x,a.y+y,.96,.96,0,(x+y)%2 ? "#f3e7ca" : "#d1dfd1");
  }
  // A rug under each pod.
  pods.forEach((pod, i) => {
    const col = RUGS[design.rugs === "Team colours" ? i % RUGS.length : { Forest: 4, Ocean: 5, Berry: 2, Gold: 3 }[design.rugs]];
    top(c, pod.x, pod.y, pod.w, pod.h, 0, col[0]);
    top(c, pod.x + 0.15, pod.y + 0.15, pod.w - 0.3, pod.h - 0.3, 0, col[1]);
    top(c, pod.x + 0.3, pod.y + 0.3, pod.w - 0.6, pod.h - 0.6, 0, col[2]);
    for (let dx = 0.65; dx < pod.w - 0.6; dx += 1) {
      for (let dy = 0.65; dy < pod.h - 1.55; dy += 0.95) top(c, pod.x + dx, pod.y + dy, 0.3, 0.3, 0, col[3]);
    }
    // Weave the team name into the clear front edge, along the two tile axes.
    c.save();
    const [x, y] = iso(pod.x + pod.w / 2, pod.y + pod.h - 0.96);
    c.transform(1, 0.5, -1, 0.5, x, y);
    c.font = "bold 16px sans-serif";
    c.textAlign = "center";
    c.textBaseline = "middle";
    const width = (pod.w - 0.9) * 16;
    c.fillStyle = "#40271e";
    c.fillText(pod.name, 1, 1, width);
    c.fillStyle = "#fff4d6";
    c.fillText(pod.name, 0, 0, width);
    c.restore();
  });

  // Your office: a deep green carpet with a gold border, and a rug under the desk.
  if (study) {
    top(c, study.x, study.y, study.w, study.h, 0, "#c9a85a");
    top(c, study.x + 0.1, study.y + 0.1, study.w - 0.2, study.h - 0.2, 0, "#2f5e4a");
    top(c, study.x + 0.9, study.y + 0.8, 3.0, 2.9, 0, "#8a3a2c");
    top(c, study.x + 1.0, study.y + 0.9, 2.8, 2.7, 0, "#a5483a");
    for (let dx = 0; dx < 2.6; dx += 0.5) top(c, study.x + 1.15 + dx, study.y + 1.05, 0.2, 0.2, 0, "#e0b45a");
  }

  // The server room: a raised floor of grey tiles.
  if (servers) {
    top(c, servers.x, servers.y, servers.w, servers.h, 0, "#6c737b");
    for (let dx = 0; dx < servers.w - 0.05; dx += 0.6) {
      for (let dy = 0; dy < servers.h - 0.05; dy += 0.6) {
        top(c, servers.x + dx + 0.04, servers.y + dy + 0.04, Math.min(0.52, servers.w - dx - 0.08), Math.min(0.52, servers.h - dy - 0.08), 0, (Math.round(dx / 0.6) + Math.round(dy / 0.6)) % 2 ? "#9aa1a8" : "#a7adb3");
      }
    }
  }

  for (const a of areas.filter(a => a.kind === "bathroom")) {
    top(c, a.x, a.y, a.w, a.h, 0, "#8baeb2");
    for (let x = 0; x < a.w - 0.05; x++) {
      for (let y = 0; y < a.h; y++) {
        top(c, a.x + x, a.y + y, Math.min(1, a.w - x) - 0.06, 0.94, 0, (x + y) % 2 ? "#c5dfd9" : "#e2ece2");
      }
    }
  }

  // Meeting rooms: grey-blue carpet tiles inside a pale border.
  for (const r of rooms) {
    top(c, r.x, r.y, r.w, r.h, 0, "#e9e2d2");
    top(c, r.x + 0.12, r.y + 0.12, r.w - 0.24, r.h - 0.24, 0, "#55697a");
    for (let dx = 0; dx < r.w - 0.3; dx += 0.7) {
      for (let dy = 0; dy < r.h - 0.3; dy += 0.7) {
        top(c, r.x + 0.15 + dx, r.y + 0.15 + dy, Math.min(0.66, r.w - 0.3 - dx), Math.min(0.66, r.h - 0.3 - dy), 0, (Math.round(dx / 0.7) + Math.round(dy / 0.7)) % 2 ? "#61778a" : "#5a6f81");
      }
    }
  }

  // Walls with wainscot, rail and skirting: left walls first, so back walls overlap them at the corners.
  for (const [x0, y0, x1, y1] of walls) {
    if (y0 !== y1) box(c, x0 - 0.3, y0 - 0.3, 0, 0.3, y1 - y0 + 0.3, 66, "#a98a63", shade, "#d9bd8e");
  }
  for (const [x0, y0, x1, y1] of walls) {
    if (y0 === y1) box(c, x0 - 0.3, y0 - 0.3, 0, x1 - x0 + 0.3, 0.3, 66, "#a98a63", paint, "#c0a074");
  }
  for (const [x0, y0, x1, y1] of walls) {
    if (y0 === y1) {
      faceY(c, y0, x0, x1, 0, 22, trim);
      for (let x = x0 + 0.5; x < x1; x += 0.5) faceY(c, y0, x, x + 0.07, 0, 21, dark);
    } else {
      faceX(c, x0, y0, y1, 0, 22, dark);
      for (let y = y0 + 0.5; y < y1; y += 0.5) faceX(c, x0, y, y + 0.07, 0, 21, "#00000020");
    }
  }
  for (const [x0, y0, x1, y1] of walls) {
    if (y0 === y1) faceY(c, y0, x0, x1, 21, 24, "#8f5a38"), faceY(c, y0, x0, x1, 0, 3, "#7d4d31");
    else faceX(c, x0, y0, y1, 21, 24, "#7a4a30"), faceX(c, x0, y0, y1, 0, 3, "#6b4029");
  }

  // In a narrow shaft the WC back wall projects across the server room.
  // Keep the upper face of the nearer wall in front of the WC wainscot.
  if (servers && areas.some(a => a.kind === "bathroom")) {
    faceX(c, servers.x, servers.y, servers.y + servers.h, 24, 66, "#d9bd8e");
  }

  // Fixed things on the walls.
  for (const { k, x, y } of items) {
    // Things on the back wall stand at its foot (the coffee counter a little out from it).
    const wy = k === "coffee" ? y - 0.1 : y;
    if (k === "window") faceX(c, x, y - 0.1, y + 1.6, 24, 60, "#7a4a30");
    if (k === "coffee") {
      faceY(c, wy, x + 0.15, x + 0.75, 42, 56, "#38241d");
      faceY(c, wy, x + 0.23, x + 0.67, 44, 54, "#e08a2e");
      faceY(c, wy, x + 0.23, x + 0.67, 44, 48, "#39696b");
      faceY(c, wy, x + 1.05, x + 1.85, 40, 54, "#38241d");
      faceY(c, wy, x + 1.13, x + 1.77, 42, 52, "#9cc7bd");
      faceY(c, wy, x + 1.35, x + 1.6, 42, 49, "#c93f26");
    }
    if (k === "board") {
      faceY(c, wy, x - 0.1, x + 3.1, 26, 60, "#7a4a30");
      faceY(c, wy, x, x + 3, 28, 58, "#f7f1e2");
      faceY(c, wy, x + 0.98, x + 1.02, 30, 56, "#d8c7a3");
      faceY(c, wy, x + 1.98, x + 2.02, 30, 56, "#d8c7a3");
    }
    if (k === "door") {
      faceY(c, wy, x, x + 1.5, 0, 50, "#7a4a30");
      faceY(c, wy, x + 0.12, x + 1.38, 0, 48, "#c93f26");
      faceY(c, wy, x + 0.3, x + 1.2, 24, 43, "#f7d98a");
      faceY(c, wy, x + 0.3, x + 1.2, 4, 19, "#a93420");
      faceY(c, wy, x + 1.15, x + 1.28, 20, 23, "#ffd35a");
      faceY(c, wy, x + 0.45, x + 1.05, 31, 36, "#38241d");
      faceY(c, wy, x + 0.55, x + 0.95, 33, 34, "#f7d98a");
    }
    if (k === "lift") {
      faceY(c, wy, x, x + 1.7, 0, 52, "#5b5560");
      faceY(c, wy, x + 0.15, x + 1.55, 0, 46, "#a9a3a0");
      faceY(c, wy, x + 0.15, x + 0.84, 0, 46, "#c3bdb8");
      faceY(c, wy, x + 0.83, x + 0.87, 0, 46, "#5b5560");
      faceY(c, wy, x + 0.6, x + 1.1, 48, 51, "#ffd35a");
    }
  }
  // Seasonal dressing on the walls.
  if (season === "christmas") {
    alongWalls(c, walls, 61, 64, "#2f6b45");
    // A wreath on the door (your office door has its own).
    const d = items.find((it) => it.k === "door");
    if (d) {
      faceY(c, d.y, d.x + 0.5, d.x + 1.0, 30, 46, "#2f6b45");
      faceY(c, d.y, d.x + 0.62, d.x + 0.88, 34, 42, "#c93f26");
      faceY(c, d.y, d.x + 0.68, d.x + 0.82, 26, 31, "#c93f26");
    }
  } else if (season === "halloween") {
    bunting(c, walls, ["#e07a1e", "#5b3a7a", "#1f1b22"]);
  } else if (season === "valentine") {
    bunting(c, walls, ["#e0607e", "#c93f26", "#f7d9df"]);
  }
  return { img, ox, oy };
}
