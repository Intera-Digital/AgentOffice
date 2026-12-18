import type { Person } from "../world.ts";
import { INK, personSprite } from "./characters.ts";
import { fillPoly, iso, type Ctx } from "./iso.ts";

function pixels(c: Ctx) {
  return (x: number, y: number, w: number, h: number, colour: string) => {
    c.fillStyle = colour;
    c.fillRect(Math.round(x), Math.round(y), w, h);
  };
}

/** Seen through the glass, behind the frame and sill. */
export function drawWindowCleaner(c: Ctx, p: Person, t: number, age: number) {
  const [x, y] = iso(p.x, p.y);
  c.save();
  c.translate(Math.round(x), Math.round(y));
  c.beginPath();
  c.moveTo(0, -57);
  c.lineTo(-24, -45);
  c.lineTo(-24, -15);
  c.lineTo(0, -27);
  c.closePath();
  c.clip();
  const px = pixels(c);
  const rise = t ? 32 * (1 - Math.min(1, age, 14 - age)) : 0;
  c.translate(-15, -11 + Math.round(rise));
  px(-7, -55, 1, 50, "#586876");
  px(9, -55, 1, 50, "#586876");
  c.drawImage(personSprite(p.id, p.look, 0, "stand", 0, t % 4 < 0.15, false), -17, -42);
  const wipe = Math.round(8 * Math.sin(t * 3.5));
  px(6, -27 + wipe, 2, 12, "#384456");
  px(5, -19 + wipe, 4, 3, p.look.skin);
  px(1, -29 + wipe, 12, 3, "#f2bc49");
  px(1, -30 + wipe, 12, 1, "#263b47");
  for (let i = 0; i < 3; i++) px(3 + i * 4, -28 + wipe + (t * 9 + i * 5) % 12, 1, 2, "#e5fdff");
  c.restore();
}

/** Equipment is mirrored with the sprite. Local origin is between the shoes. */
export function drawVisitor(c: Ctx, p: Person, dir: number, t: number) {
  c.save();
  c.translate(p.px!, p.py!);
  c.scale(dir === 1 || dir === 2 ? -1 : 1, 1);
  const px = pixels(c);
  const wave = Math.sin(t * 7);
  const bob = p.go ? Math.round(wave) : 0;
  const white = "#fff7df", dark = "#27344b", gold = "#ffbe43", silver = "#acc9d6";
  const hand = p.look.skin;
  if (p.effect === "slice") {
    c.translate(5, -13 - Math.round(3 * wave));
    px(0, 0, 4, 3, hand);
    px(1, -3, 7, 2, "#ad4a20");
    px(2, -2, 6, 2, gold);
    px(3, 0, 4, 1, gold);
    px(4, 1, 2, 1, gold);
    px(4, -2, 2, 2, "#d63e27");
  } else if (p.effect === "pose") {
    px(5, -18, 4, 5, p.look.shirt);
    px(8, -21, 3, 6, hand);
    px(8, -24, 1, 4, hand);
    px(11, -24, 1, 4, hand);
  } else if (p.visitor === "pizza") {
    c.translate(0, bob);
    const serve = p.effect === "serve";
    if (serve) {
      px(-8, -25, 18, 10, INK);
      px(-7, -24, 16, 9, white);
      px(-5, -22, 12, 2, "#d7412b");
    }
    for (let i = 0; i < (serve ? 1 : 3); i++) {
      const y = -11 - i * 4;
      px(-9, y, 21, 5, INK);
      px(-8, y + 1, 19, 3, white);
      for (let j = 0; j < 5; j++) px(-8 + j * 4, y + 2, 2, 2, "#d7412b");
    }
    if (serve) {
      px(-9, -16, 21, 6, white);
      px(-6, -16, 15, 5, "#cb6628");
      px(-5, -15, 13, 3, gold);
      for (const x of [-4, 0, 5]) px(x, -15, 2, 2, "#bb3829");
    }
    px(-8, -9, 3, 2, hand);
    px(7, -9, 3, 2, hand);
  } else if (p.visitor === "maintenance") {
    px(-12, -10 + bob, 9, 7, INK);
    px(-11, -9 + bob, 7, 5, "#ce4930");
    px(-9, -8 + bob, 3, 2, silver);
    const turn = !p.go && p.icon === "gear" ? Math.round(wave * 4) : 0;
    for (let i = 0; i < 9; i++) px(7 + turn * i / 8, -12 - i, 2, 2, silver);
    px(5 + turn, -21, 6, 3, silver);
    px(5 + turn, -23, 2, 3, silver);
    px(9 + turn, -23, 2, 3, silver);
    px(6, -14, 4, 3, hand);
    if (turn > 2) {
      px(15, -25, 5, 1, gold);
      px(17, -27, 1, 5, white);
    }
  } else if (p.visitor === "guard") {
    const sweep = Math.round(Math.sin(t * 2.3) * 6);
    const end = (dir > 1 ? -9 : 13) + sweep;
    fillPoly(c, [[14, -16], [49, end - 7], [53, end + 5], [14, -12]], "rgba(255,239,151,.36)");
    px(2, -16, 3, 3, gold);
    px(6, -15, 8, 3, dark);
    px(12, -17, 4, 7, "#111d32");
    px(15, -16, 2, 5, "#fff8ad");
    px(7, -14, 3, 3, hand);
  } else if (p.visitor === "photographer") {
    c.translate(3, (p.go ? -13 : -21) + bob);
    px(-6, -4, 14, 9, INK);
    px(-5, -3, 12, 7, dark);
    px(-4, -6, 6, 3, silver);
    px(0, -3, 7, 7, silver);
    px(1, -2, 5, 5, "#233047");
    px(2, -1, 2, 2, "#70deff");
    px(-6, 1, 3, 3, hand);
    if (p.effect === "flash") {
      px(-8, -6, 14, 2, white);
      px(-2, -12, 2, 14, white);
      px(-4, -8, 6, 6, "#ffffff");
    }
  } else if (p.visitor === "candidate") {
    if (dir < 2) {
      px(1, -18, 3, 7, white);
      px(2, -17, 1, 6, "#cd5360");
    }
    if (p.pose !== "sit") {
      const fidget = p.go ? bob : Math.round(1.5 * wave);
      px(6, -12 + fidget, 9, 11, "#75442f");
      px(7, -11 + fidget, 7, 8, white);
      for (let i = 0; i < 3; i++) px(8, -10 + fidget + i * 2, 5 - i, 1, "#7593ad");
      px(5, -9 + fidget, 3, 3, hand);
    }
  } else if (p.visitor === "pest") {
    const lift = Math.round(wave * 3);
    for (let i = 0; i < 14; i++) px(5 + i, -11 - i * 0.6 + lift * i / 14, 2, 2, "#a57645");
    c.translate(20, -22 + lift);
    px(-5, -4, 11, 9, "rgba(192,230,219,.54)");
    for (let i = -4; i <= 4; i += 4) px(i, -5, 1, 10, "#d6f5f5");
    for (const i of [-6, 5]) px(-4, i, 9, 2, dark);
    for (const i of [-6, 5]) px(i, -4, 2, 10, dark);
  }
  c.restore();
}

export function drawMouse(c: Ctx, x: number, y: number, dir: number, t: number) {
  c.save();
  c.translate(Math.round(x), Math.round(y));
  c.scale(dir === 1 || dir === 2 ? -1 : 1, 1);
  const px = pixels(c);
  const step = Math.round(Math.sin(t * 19));
  px(-9, -2 + step, 6, 1, "#ed9396");
  px(-5, -2, 3, 1, "#ed9396");
  px(-4, -4 + step, 8, 4, "#534852");
  px(-3, -5 + step, 5, 3, "#89808a");
  px(2, -4 + step, 4, 3, "#89808a");
  px(1, -7 + step, 3, 3, "#da9698");
  px(4, -4 + step, 1, 1, INK);
  px(6, -2 + step, 1, 1, "#ffb5b4");
  c.restore();
}
