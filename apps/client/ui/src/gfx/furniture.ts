/** Furniture sprites and the static floor (planks, rugs, walls, wall art). */
import { hasPerk, PERKS, type ItemKind, type LayoutView, type PerkId } from "@agent-office/protocol";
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
};

const DRAW: Partial<Record<ItemKind, (c: Ctx) => void>> = {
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

export function furnitureSprite(kind: ItemKind, x = 0, y = 0): Sprite | null {
  if (kind === "plant") {
    const scale = [0.7, 0.85, 1][Math.abs(Math.round(x * 7 + y * 3)) % 3];
    return sprite("plant" + scale, (c) => drawPlant(c, scale));
  }
  const draw = DRAW[kind];
  return draw ? sprite(kind, draw) : null;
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
  box(c, 0.5, y, 18, 0.12, 0.76, 13, "#6a6470", "#9fe0dd", "#443f4a");
  faceX(c, 0.62, y + 0.3, y + 0.46, 23, 26, sticker);
}

/** The things on an agent's desk, earned level by level. */
export const deskTopSprite = (level: number, colour: string) => {
  const has = (id: PerkId) => hasPerk(level, id);
  const earned = PERKS.filter((k) => level >= k.level).length;
  return sprite(`top${earned}${colour}`, (c) => {
    if (has("plant")) {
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
export function buildFloor({ W, D, pods, items }: LayoutView): Floor {
  const ox = Math.round((D + 0.5) * 16) + 4;
  const oy = 78;
  const img = canvas((W + D + 1) * 16 + 8, (W + D + 1) * 8 + 66 + 24);
  const c = ctx2d(img);
  c.translate(ox, oy);

  // Slab and planks.
  box(c, -0.3, -0.3, -9, W + 0.3, D + 0.3, 9, "#b87b48", "#7a4a30", "#5f3826");
  const planks = ["#c98d56", "#c48750", "#cf945d", "#c18249"];
  for (let row = 0; row < D * 2; row++) {
    for (let col = 0; col <= Math.ceil(W / 3); col++) {
      const offset = ((row * 7) % 5) * 0.5;
      const x0 = Math.max(0, col * 3 - offset);
      const x1 = Math.min(W, col * 3 + 3 - offset);
      if (x1 > x0) top(c, x0, row / 2, x1 - x0, 0.5, 0, planks[(col * 3 + row * 5) % 4]);
    }
  }
  for (let row = 1; row < D * 2; row++) {
    const a = iso(0, row / 2);
    const b = iso(W, row / 2);
    fillPoly(c, [a, b, [b[0], b[1] + 1], [a[0], a[1] + 1]], "#b3753f");
  }

  // A rug under each pod.
  pods.forEach((pod, i) => {
    const col = RUGS[i % RUGS.length];
    top(c, pod.x, pod.y, pod.w, pod.h, 0, col[0]);
    top(c, pod.x + 0.15, pod.y + 0.15, pod.w - 0.3, pod.h - 0.3, 0, col[1]);
    top(c, pod.x + 0.3, pod.y + 0.3, pod.w - 0.6, pod.h - 0.6, 0, col[2]);
    for (let dx = 0.65; dx < pod.w - 0.6; dx += 1) {
      for (let dy = 0.65; dy < pod.h - 0.6; dy += 0.95) top(c, pod.x + dx, pod.y + dy, 0.3, 0.3, 0, col[3]);
    }
  });

  // Walls with wainscot, rail and skirting.
  box(c, -0.3, -0.3, 0, 0.3, D + 0.3, 66, "#a98a63", "#c9ac80", "#d9bd8e");
  box(c, -0.3, -0.3, 0, W + 0.3, 0.3, 66, "#a98a63", "#efd8ab", "#c0a074");
  faceX(c, 0, 0, D, 0, 22, "#4d8481");
  faceY(c, 0, 0, W, 0, 22, "#5e9a94");
  for (let y = 0.5; y < D; y += 0.5) faceX(c, 0, y, y + 0.07, 0, 21, "#44777a");
  for (let x = 0.5; x < W; x += 0.5) faceY(c, 0, x, x + 0.07, 0, 21, "#528b87");
  faceX(c, 0, 0, D, 21, 24, "#7a4a30");
  faceY(c, 0, 0, W, 21, 24, "#8f5a38");
  faceX(c, 0, 0, D, 0, 3, "#6b4029");
  faceY(c, 0, 0, W, 0, 3, "#7d4d31");

  // Fixed things on the walls.
  for (const { k, x, y } of items) {
    if (k === "window") faceX(c, 0, y - 0.1, y + 1.6, 24, 60, "#7a4a30");
    if (k === "coffee") {
      faceY(c, 0, x + 0.15, x + 0.75, 42, 56, "#38241d");
      faceY(c, 0, x + 0.23, x + 0.67, 44, 54, "#e08a2e");
      faceY(c, 0, x + 0.23, x + 0.67, 44, 48, "#39696b");
      faceY(c, 0, x + 1.05, x + 1.85, 40, 54, "#38241d");
      faceY(c, 0, x + 1.13, x + 1.77, 42, 52, "#9cc7bd");
      faceY(c, 0, x + 1.35, x + 1.6, 42, 49, "#c93f26");
    }
    if (k === "board") {
      faceY(c, 0, x - 0.1, x + 3.1, 26, 60, "#7a4a30");
      faceY(c, 0, x, x + 3, 28, 58, "#f7f1e2");
      faceY(c, 0, x + 0.98, x + 1.02, 30, 56, "#d8c7a3");
      faceY(c, 0, x + 1.98, x + 2.02, 30, 56, "#d8c7a3");
    }
    if (k === "door") {
      faceY(c, 0, x, x + 1.5, 0, 50, "#7a4a30");
      faceY(c, 0, x + 0.12, x + 1.38, 0, 48, "#c93f26");
      faceY(c, 0, x + 0.3, x + 1.2, 24, 43, "#f7d98a");
      faceY(c, 0, x + 0.3, x + 1.2, 4, 19, "#a93420");
      faceY(c, 0, x + 1.15, x + 1.28, 20, 23, "#ffd35a");
      faceY(c, 0, x + 0.45, x + 1.05, 31, 36, "#38241d");
      faceY(c, 0, x + 0.55, x + 0.95, 33, 34, "#f7d98a");
    }
    if (k === "lift") {
      faceY(c, 0, x, x + 1.7, 0, 52, "#5b5560");
      faceY(c, 0, x + 0.15, x + 1.55, 0, 46, "#a9a3a0");
      faceY(c, 0, x + 0.15, x + 0.84, 0, 46, "#c3bdb8");
      faceY(c, 0, x + 0.83, x + 0.87, 0, 46, "#5b5560");
      faceY(c, 0, x + 0.6, x + 1.1, 48, 51, "#ffd35a");
    }
  }
  return { img, ox, oy };
}
