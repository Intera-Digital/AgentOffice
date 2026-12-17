/** People, cats and the little icons that float over their heads. */
import type { Icon, Look, Pose } from "@agent-office/protocol";
import { canvas, ctx2d, type Ctx } from "./iso.ts";

export const INK = "#38241d";

const people = new Map<string, HTMLCanvasElement>();

export function clearPeopleCache(): void {
  people.clear();
}

/**
 * A 34×48 sprite with its feet at (17, 42), outlined in ink.
 * dir: 0 = +x, 1 = +y, 2 = −x, 3 = −y. Directions 2 and 3 show their back.
 */
export function personSprite(id: string, look: Look, dir: number, pose: Pose, frame: number, blink: boolean, mug: boolean): HTMLCanvasElement {
  const key = `${id}|${dir}|${pose}|${frame}|${blink}|${mug}`;
  const hit = people.get(key);
  if (hit) return hit;
  if (people.size > 6000) people.clear();

  const raw = canvas(34, 48);
  const c = ctx2d(raw);
  const back = dir > 1;
  const flip = dir === 1 || dir === 2;
  const px = (x: number, y: number, w: number, h: number, colour: string) => {
    c.fillStyle = colour;
    c.fillRect(17 + (flip ? -x - w : x), 42 + y, w, h);
  };
  const seated = pose !== "stand" && pose !== "walk";
  const bob = seated ? -3 : pose === "walk" && frame % 2 ? -1 : 0;
  const L = look;

  // Legs.
  if (seated) {
    px(-4, -11, 9, 4, L.pants);
    px(2, -9, 3, 6, L.pants);
    px(2, -4, 5, 2, "#2a1d1c");
  } else {
    const left = pose === "walk" ? [0, -2, 0, 0][frame] : 0;
    const right = pose === "walk" ? [0, 0, 0, -2][frame] : 0;
    px(-4, -8, 3, 7 + left, L.pants);
    px(1, -8, 3, 7 + right, L.pants);
    px(-4, -1 + left, 4, 2, "#2a1d1c");
    px(1, -1 + right, 4, 2, "#2a1d1c");
  }

  // Body and arms.
  const body = -18 + bob;
  px(-5, body, 10, 11, L.shirt);
  px(2, body, 3, 11, L.shirt2);
  px(-5, body + 9, 10, 2, L.shirt2);
  if (pose === "type") {
    px(-6, body + 2, 3, 5, L.shirt);
    px(-4, body + 6 + (frame % 2), 7, 2, L.shirt);
    px(3, body + 6 + (frame % 2), 3, 2, L.skin);
    px(4, body + 3, 3, 4, L.shirt2);
    px(6, body + 6 + ((frame + 1) % 2), 3, 2, L.skin);
  } else {
    const swing = pose === "walk" ? [0, 1, 0, -1][frame] : 0;
    px(-7, body + 1, 3, 8 + swing, L.shirt);
    px(-7, body + 8 + swing, 3, 2, L.skin);
    if (mug) {
      px(4, body + 2, 3, 4, L.shirt2);
      px(6, body + 4, 3, 2, L.skin);
      px(8, body + 1, 4, 5, "#fff");
      px(8, body + 1, 4, 1, "#6b3a2a");
    } else {
      px(5, body + 1, 2, 8 - swing, L.shirt2);
      px(5, body + 8 - swing, 2, 2, L.skin);
    }
  }

  // Head and face.
  const napping = pose === "nap";
  const head = -30 + bob + (napping ? 2 : 0);
  const hair = L.hair;
  const hair2 = L.hair2;
  px(-2, head + 11, 4, 2, L.skin2);
  px(-6, head, 12, 12, L.skin);
  if (!back) {
    px(-6, head + 9, 12, 3, L.skin2);
    px(-4, head + 8, 10, 3, L.skin);
    if (L.beard) {
      px(-6, head + 7, 2, 4, hair);
      px(-5, head + 9, 11, 4, hair);
      px(1, head + 10, 3, 1, L.skin2);
    }
    if (blink || napping) {
      px(-1, head + 7, 2, 1, INK);
      px(3, head + 7, 2, 1, INK);
    } else {
      px(-1, head + 5, 2, 3, INK);
      px(3, head + 5, 2, 3, INK);
      px(-1, head + 5, 1, 1, "#fff");
      px(3, head + 5, 1, 1, "#fff");
    }
    if (!L.beard) px(1, head + 9, 2, 1, L.skin2);
  }

  const m = head;
  switch (L.style) {
    case "bun":
      px(-7, m - 2, 14, 5, hair); px(-7, m + 2, 4, 6, hair); px(-3, m - 6, 6, 5, hair); px(0, m - 6, 3, 5, hair2);
      if (back) { px(-7, m, 14, 10, hair); px(1, m, 6, 10, hair2); }
      break;
    case "beanie":
      px(-7, m - 3, 14, 6, L.hat); px(-6, m - 5, 12, 3, L.hat); px(-7, m + 1, 14, 2, "#f3e3c2");
      if (back) px(-6, m + 3, 12, 6, hair); else px(-6, m + 3, 2, 5, hair);
      break;
    case "cap":
      px(-7, m - 3, 13, 6, L.hat); px(-5, m - 4, 10, 2, L.hat);
      if (back) { px(-6, m + 3, 12, 6, hair); px(-1, m + 1, 4, 2, hair); }
      else { px(3, m + 2, 7, 2, L.hat); px(3, m + 3, 7, 1, INK); px(-6, m + 3, 2, 5, hair); }
      break;
    case "fluff":
      px(-8, m - 3, 16, 6, hair); px(-6, m - 6, 11, 4, hair); px(-9, m, 5, 7, hair); px(3, m - 4, 5, 5, hair2);
      if (back) { px(-8, m, 16, 10, hair); px(2, m, 6, 10, hair2); } else px(5, m + 1, 3, 3, hair2);
      break;
    case "bob":
      px(-7, m - 3, 14, 6, hair); px(-8, m, 4, 13, hair); px(5, m, 3, 12, hair2);
      if (back) { px(-8, m, 16, 13, hair); px(2, m, 6, 13, hair2); } else px(-4, m + 2, 9, 2, hair);
      break;
    case "long":
      px(-7, m - 2, 14, 5, hair); px(-8, m, 4, 18, hair);
      if (back) { px(-8, m, 16, 18, hair); px(2, m, 6, 18, hair2); }
      else { px(-2, m + 2, 8, 1, hair); px(6, m + 1, 2, 10, hair2); }
      break;
    case "mohawk":
      px(-3, m - 6, 7, 8, hair); px(1, m - 6, 3, 8, hair2);
      if (back) px(-2, m, 5, 9, hair);
      px(-6, m, 2, 5, L.skin2);
      break;
    case "short":
      px(-7, m - 2, 14, 5, hair); px(-7, m + 2, 3, 4, hair); px(3, m - 2, 4, 3, hair2);
      if (back) { px(-7, m, 14, 8, hair); px(2, m, 5, 8, hair2); }
      break;
    default: // bald
      px(-5, m - 1, 10, 1, L.skin); px(-3, m, 3, 1, "#fff5e2");
      if (back) px(-6, m + 5, 12, 4, hair); else px(-6, m + 4, 2, 4, hair);
  }
  if (L.glasses && !back) {
    for (const x of [-2, 2]) {
      px(x, m + 4, 4, 1, INK);
      px(x, m + 8, 4, 1, INK);
      px(x, m + 4, 1, 5, INK);
    }
    px(6, m + 4, 1, 5, INK);
  }

  // One-pixel ink outline.
  const out = canvas(34, 48);
  const o = ctx2d(out);
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) o.drawImage(raw, dx, dy);
  o.globalCompositeOperation = "source-in";
  o.fillStyle = INK;
  o.fillRect(0, 0, 34, 48);
  o.globalCompositeOperation = "source-over";
  o.drawImage(raw, 0, 0);
  people.set(key, out);
  return out;
}

const CAT_COATS = [["#3a3238", "#2a2329"], ["#d98a45", "#b56b2c"], ["#e9e0d2", "#c4b8a6"], ["#8a8288", "#6a6268"]];

export function drawCat(c: Ctx, x: number, y: number, dir: number, napping: boolean, frame: number, variant: number): void {
  const flip = dir === 1 || dir === 2;
  const px = (dx: number, dy: number, w: number, h: number, colour: string) => {
    c.fillStyle = colour;
    c.fillRect(x + (flip ? -dx - w : dx), y + dy, w, h);
  };
  const [coat, dark] = CAT_COATS[variant % CAT_COATS.length];
  if (napping) {
    px(-6, -5, 12, 5, coat); px(-5, -6, 9, 1, coat); px(3, -7, 4, 4, coat);
    px(3, -8, 1, 1, coat); px(6, -8, 1, 1, coat); px(-6, -1, 9, 1, dark);
    return;
  }
  px(-5, -7, 10, 4, coat);
  px(-5, -4, 2, 4 - frame, dark); px(-2, -4, 2, 3 + frame, dark); px(2, -4, 2, 4 - frame, dark);
  px(4, -10, 5, 5, coat); px(4, -12, 1, 2, coat); px(8, -12, 1, 2, coat);
  px(6, -8, 1, 1, "#ffd35a"); px(8, -8, 1, 1, "#ffd35a");
  px(-7, -12, 2, 6, coat);
}

/** Icon bitmaps: colour, then rows where # is a pixel. */
const ICONS: Record<Icon, string[]> = {
  bang: ["#c93f26", ".##.", ".##.", ".##.", "....", ".##."],
  ask: ["#c93f26", ".##.", "#..#", "..#.", "....", "..#."],
  tick: ["#2f7d4a", "....#", "...##", "#.##.", "###..", ".#..."],
  zzz: ["#39696b", "####", "..#.", ".#..", "####"],
  heart: ["#c93f26", ".#.#.", "#####", "#####", ".###.", "..#.."],
  dots: ["#74564a", ".....", ".....", "#.#.#", "....."],
  cup: ["#6b3a2a", "####.", "#####", "#####", "####.", ".##.."],
  book: ["#8c6bb1", "##.##", "##.##", "##.##", "##.##", ".###."],
  note: ["#b9671b", "#####", "#...#", "#.###", "#...#", "#####"],
  pause: ["#74564a", "##.##", "##.##", "##.##", "##.##"],
  star: ["#cc9b2b", "..#..", "#####", ".###.", "##.##"],
};

/** A small speech-bubble icon with its tail at (x, y). */
export function drawIcon(c: Ctx, x: number, y: number, icon: Icon): void {
  const [colour, ...rows] = ICONS[icon] ?? ICONS.dots;
  const alert = icon === "bang" || icon === "ask";
  c.fillStyle = INK;
  c.fillRect(x - 7, y - 13, 14, 13);
  c.fillRect(x - 1, y, 3, 2);
  c.fillStyle = alert ? "#ffe08a" : "#fff";
  c.fillRect(x - 6, y - 12, 12, 11);
  c.fillRect(x, y - 1, 1, 2);
  c.fillStyle = colour;
  const left = x - Math.ceil(rows[0].length / 2);
  const topY = y - 6 - Math.floor(rows.length / 2);
  rows.forEach((row, r) => [...row].forEach((ch, col) => ch === "#" && c.fillRect(left + col, topY + r - 1, 1, 1)));
}
