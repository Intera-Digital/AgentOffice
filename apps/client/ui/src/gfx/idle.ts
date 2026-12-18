import type { Beat } from "../idle.ts";
import type { Person } from "../world.ts";
import { personSprite, INK, type Extras } from "./characters.ts";
import type { Ctx } from "./iso.ts";

export function lean(b: Beat, t: number) {
  const u = (t - b.start) / b.duration;
  if (b.action === "fall") return -1.32 * Math.min(1, Math.max(0, (u - 0.25) * 9), (1 - u) * 4);
  if (b.action === "feet" || b.action === "shades") return -0.24 * Math.sin(Math.PI * u);
  return 0;
}

export function drawIdle(c: Ctx, p: Person, b: Beat, t: number, blink: boolean, extras: Extras, other?: Person) {
  const a = b.action,
    age = t - b.start,
    u = age / b.duration;
  const round = Math.round,
    wave = Math.sin(age * 7),
    pulse = round(wave * 2),
    beat = round(Math.sin(age * 4));
  const lift = Math.min(1, u * 6, (1 - u) * 6),
    down = round(9 * (1 - lift));
  const side = other && other.px! < p.px! ? -1 : 1;
  const { skin, shirt, shirt2, pants } = p.look;
  const white = "#fff5dc",
    dark = "#283345",
    red = "#fc604c",
    blue = "#52cfff",
    gold = "#ffbd49",
    green = "#65c47b";
  c.save();
  c.translate(p.px!, p.py!);
  c.scale(side, 1);
  const box = (x: number, y: number, w: number, h: number, col: string) => {
    c.fillStyle = col;
    c.fillRect(round(x), round(y), w, h);
  };
  const line = (x: number, y: number, X: number, Y: number, col: string, size = 1) => {
    const n = Math.max(1, Math.ceil(Math.hypot(X - x, Y - y)));
    for (let i = 0; i <= n; i++) box(x + ((X - x) * i) / n, y + ((Y - y) * i) / n, size, size, col);
  };
  const arm = (s: number, x: number, y: number) => {
    const elbow = s * 7;
    line(s * 5 - 1, -19, elbow - 1, (y - 17) / 2, s < 0 ? shirt : shirt2, 3);
    line(elbow - 1, (y - 17) / 2, x - 1, y - 1, s < 0 ? shirt : shirt2, 3);
    box(x - 1, y - 1, 3, 3, skin);
  };
  const hands = (x: number, y: number, r = 5) => {
    arm(-1, x - r, y);
    arm(1, x + r, y);
  };
  const cup = (x: number, y: number) => {
    box(x + 4, y + 1, 2, 3, white);
    box(x, y, 5, 5, white);
    box(x, y, 5, 1, INK);
  };
  if (a === "hide") {
    c.translate(0, round(u * 10));
    c.globalAlpha = 1 - u;
  } else {
    const sleep = a === "sleep" && u < 0.86;
    const dir = a === "spin" ? Math.floor(u * 12) % 4 : a === "look" ? [0, 1, 2, 1, 0][Math.floor(u * 5)] : 0;
    c.rotate(lean(b, t));
    if (a === "dance") {
      c.translate(pulse, beat);
      c.rotate(wave * 0.13);
    }
    if (a === "music") c.translate(0, beat);
    if (a === "chin" || a === "peek" || sleep) c.rotate((a === "peek" ? 0.35 : 0.18) * lift);
    if (a === "sleep") c.translate(0, sleep ? round(4 * u) : u < 0.91 ? -3 : 0);
    const custom = !["spin", "look", "fall"].includes(a);
    c.drawImage(
      personSprite(p.id, p.look, dir, sleep ? "nap" : "sit", 0, blink || a === "yawn" || a === "stretch", false, {
        ...extras,
        customArms: custom,
        feetUp: a === "feet",
      }),
      -17,
      -42,
    );
    if (!custom) {
      c.restore();
      return;
    }
    if (b.reply && a !== "wave" && a !== "talk" && a !== "rps") {
      arm(-1, -6, -13);
      arm(1, 6, a === "send" && u > 0.72 ? -31 : -22 + beat);
      c.restore();
      return;
    }
  }
  const y = -21 + down;
  switch (a) {
    case "phone":
    case "selfie":
    case "share": {
      const x = a === "phone" ? 4 : 12,
        top = y - (a === "selfie" ? 9 : 2);
      arm(1, x, top + 5);
      box(x - 2, top, 6, 9, dark);
      box(x - 1, top + 1, 4, 6, blue);
      box(x - 1, top + 2 + (Math.floor(age * 5) % 4), 3, 1, white);
      if (a === "phone") arm(-1, x - 2, top + 5 + beat);
      else arm(-1, -7, -14);
      if (a === "selfie" && Math.abs(u - 0.6) < 0.035) {
        box(x - 5, top, 12, 2, white);
        box(x, top - 5, 2, 12, white);
      }
      break;
    }
    case "game":
    case "hide": {
      const h = a === "hide" ? -19 : y + beat;
      hands(2, h + 3, 7);
      box(-5, h, 14, 7, dark);
      box(-2, h + 1, 8, 5, blue);
      box(-5, h, 3, 7, red);
      box(6, h, 3, 7, gold);
      box(-4, h + 2, 2, 1, INK);
      box(7, h + 3 + beat, 1, 1, INK);
      box(1 + pulse, h + 2, 2, 2, white);
      break;
    }
    case "book":
      hands(2, y + 4, 6);
      box(-5, y, 14, 8, red);
      box(-4, y, 12, 6, white);
      box(2, y, 1, 7, INK);
      for (let i = 1; i < 6; i += 2) {
        box(-3, y + i, 4, 1, "#ba987a");
        box(4, y + i, 3, 1, "#ba987a");
      }
      box(6 - (Math.floor(age * 4) % 9), y - 1, 2, 7, white);
      break;
    case "cube":
      hands(2, y + 5);
      box(-3, y, 10, 10, dark);
      for (let i = 0; i < 9; i++)
        box(
          -2 + (i % 3) * 3,
          y + 1 + Math.floor(i / 3) * 3,
          2,
          2,
          [blue, green, white, red, gold][(i + (i < 3 ? Math.floor(age * 3) : 0)) % 5],
        );
      break;
    case "music":
      hands(0, -26 + down, 7);
      box(-7, -36, 14, 2, dark);
      for (const s of [-1, 1]) {
        box(s * 7 - 1, -35, 2, 10, dark);
        box(s * 7 - 2, -29, 4, 6, gold);
      }
      box(12, -34 + beat, 3, 2, INK);
      box(14, -39 + beat, 1, 6, INK);
      box(14, -39 + beat, 3, 1, INK);
      break;
    case "coffee":
    case "snack":
    case "sandwich": {
      const h = -16 - round(7 * lift * (0.7 + 0.3 * Math.sin(age * 3)));
      if (a === "coffee") {
        arm(-1, -6, -13);
        arm(1, 8, h + 2);
        cup(3, h);
        box(5 + beat, h - 4, 1, 3, white);
      } else {
        const r = a === "snack" ? 4 : 11;
        hands(2, h + 3, r);
        [gold, green, red, INK, gold].forEach((col, i) =>
          box(2 - r, h + i * (r > 5 ? 2 : 1), r * 2, r > 5 ? 2 : 1, col),
        );
      }
      break;
    }
    case "pen":
      arm(-1, -6, -13);
      arm(1, 10, -19);
      line(10 - 6 * wave, -19 - 6 * Math.cos(age * 7), 10 + 6 * wave, -19 + 6 * Math.cos(age * 7), dark, 2);
      break;
    case "doodle":
    case "plane":
    case "send":
    case "basket": {
      const f = Math.max(0, (u - 0.4) / 0.6);
      if (a === "basket") {
        box(29, -9, 9, 9, dark);
        box(28, -10, 11, 2, "#869497");
      }
      if (!f || a === "doodle") {
        hands(4, -17, 6);
        box(-2, -19, 13, 6, white);
        if (a === "doodle") {
          line(4 + pulse, -16, 9 + pulse, -23, dark);
          for (let i = 0; i < u * 10; i++) box(i, -17 + (i % 2), 1, 1, blue);
        } else arm(1, 5 + pulse, -17 + beat);
      } else {
        arm(-1, -7, -13);
        arm(1, 13, -24 + 6 * f);
        const x = 10 + f * (other ? Math.abs(other.px! - p.px!) - 10 : a === "basket" ? 23 : 50);
        const h = -22 + f * (other ? other.py! - p.py! : a === "basket" ? 15 : 5) - 16 * Math.sin(f * Math.PI);
        if (a === "basket") box(x, h, 3, 3, white);
        else {
          line(x - 7, h - 3, x + 4, h, white, 2);
          line(x - 4, h + 3, x + 4, h, "#b5daf2", 2);
          box(x - 4, h - 1, 6, 3, white);
        }
      }
      break;
    }
    case "plant":
      arm(-1, -6, -13);
      arm(1, 8, -23 + beat);
      box(6, -26 + beat, 7, 6, blue);
      line(11, -22 + beat, 17, -25 + beat, blue, 2);
      box(15, -12, 7, 6, "#c66a42");
      box(18, -20, 1, 8, green);
      box(14, -18, 5, 3, green);
      box(19, -21, 5, 4, green);
      box(17, -24 + (Math.floor(age * 10) % 9), 1, 2, blue);
      break;
    case "brush":
      arm(-1, -6, -13);
      arm(1, 7 + 3 * pulse, -15);
      for (let i = 0; i < 5; i++) box(9 + i * 2 + 8 * u, -15 + Math.max(0, u - 0.5) * i * 6, 1, 1, gold);
      break;
    case "stretch":
      hands(0, -14 - 24 * lift + beat, 9);
      break;
    case "feet":
      hands(0, -28 + down, 8);
      for (let i = 0; i < 2; i++) {
        line(1, -11 + i * 3, 13, -16 + i * 4, pants, 3);
        box(13, -19 + i * 5, 4, 6, INK);
      }
      break;
    case "yawn":
      box(1, -24, 3, 3, INK);
      hands(2, -27 + beat, 3);
      break;
    case "chin":
      arm(-1, -6, -13);
      arm(1, 3, -21 + beat);
      break;
    case "knuckles":
      hands(1, -18 + beat, 2 + Math.abs(pulse));
      break;
    case "watch":
      arm(-1, 1, -19 + beat);
      box(-3, -20 + beat, 3, 4, dark);
      box(-2, -19 + beat, 2, 2, gold);
      arm(1, 4, -18 + beat);
      break;
    case "sleep":
      hands(1, -15, 6);
      if (u < 0.86) {
        const h = -40 + beat;
        box(9, h, 5, 1, white);
        line(13, h, 9, h + 4, white);
        box(9, h + 4, 5, 1, white);
      } else box(10, -39, 2, 5, gold);
      break;
    case "dance":
    case "wave":
      arm(-1, -9, a === "dance" ? -23 + 3 * pulse : -13);
      arm(1, 10 + pulse, -30 + beat);
      break;
    case "gum":
      hands(0, -13, 7);
      if (u < 0.85) {
        const r = round(7 * u);
        box(6 - r, -24 - r, 2 * r + 1, 2 * r + 1, "#fa83b7");
        box(6 - r, -24 - r, 2, 2, white);
      } else for (let i = 0; i < 6; i++) box(6 + 8 * Math.cos(i), -24 + 8 * Math.sin(i), 2, 2, "#fa83b7");
      break;
    case "think":
    case "talk":
      hands(0, -13 + beat, 7);
      if (a === "think" || Math.floor(age * 1.5) % 2 === Number(!!b.reply)) {
        box(7, -35, 2, 2, white);
        box(9, -38, 3, 2, white);
        box(6, -46, 15, 8, white);
        for (let i = 0; i <= Math.floor(age * 4) % 3; i++) box(8 + i * 4, -43, 2, 2, INK);
      }
      break;
    case "rps": {
      const reveal = u > 0.62,
        h = reveal ? -21 : -21 + 3 * pulse;
      arm(-1, -6, -13);
      arm(1, 12, h);
      box(11, h - 2, 5, 5, skin);
      const move = (Math.floor(b.start) + Number(!!b.reply)) % 3;
      if (reveal && move)
        for (let i = 0; i < (move === 1 ? 4 : 2); i++) box(15, h - 2 + i * (move === 1 ? 1 : 3), 4, 1, skin);
      break;
    }
    case "peek":
      hands(2, -15 + beat, 6);
      break;
    case "juggle":
      hands(0, -17 + beat, 9);
      for (let i = 0; i < 3; i++) {
        const phase = (age * 1.4 + i / 3) % 2;
        box(
          -11 + 18 * (1 - Math.abs(1 - phase)),
          -20 - 23 * Math.abs(Math.sin(phase * Math.PI)),
          4,
          4,
          [red, blue, gold][i],
        );
      }
      break;
    case "tower": {
      const count = Math.floor(u * 5);
      arm(-1, -6, -13);
      for (let i = 0; i < count; i++) cup(12, -13 - i * 5);
      arm(1, 10, -11 - count * 5 + beat);
      cup(10, -15 - count * 5 + beat);
      break;
    }
    case "shades":
      hands(0, -27 + down, 7);
      box(-5, -28 + down, 12, 2, dark);
      box(-4, -27 + down, 5, 3, dark);
      box(2, -27 + down, 5, 3, dark);
      box(-3, -27 + down, 2, 1, white);
      break;
  }
  c.restore();
}
