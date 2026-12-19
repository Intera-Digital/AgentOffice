import type { Person } from "../world.ts";
import { INK } from "./characters.ts";
import type { Ctx } from "./iso.ts";

/** Coordinates relative to the worker's feet, mirrored with the character sprite. */
export function drawCleaning(c: Ctx, p: Person, dir: number, time: number) {
  c.save();
  c.translate(p.px!, p.py!);
  c.scale(dir === 1 || dir === 2 ? -1 : 1, 1);
  const box = (x: number, y: number, w: number, h: number, colour: string) => {
    c.fillStyle = colour;
    c.fillRect(Math.round(x), Math.round(y), w, h);
  };
  const vacuum = p.cleaning === "vacuum";
  const stroke = p.go ? 0 : Math.sin(time * (vacuum ? 4 : 5));
  const hand = 8 + Math.round(2 * stroke);
  // Push the vacuum along the aisle, swing the mop across it.
  const x = 16 + Math.round(5 * stroke);
  const y = (dir > 1 ? -6 : 6) + Math.round((vacuum ? 2 : -3) * stroke);
  const steel = "#c5e1e6";
  box(x - 7, y, 15, 3, "rgba(44,28,35,.25)");
  if (vacuum) {
    box(x - 7, y - 3, 15, 5, INK);
    box(x - 6, y - 2, 13, 2, "#ef5747");
    box(x - 4, y - 1, 7, 1, "#ffca74");
    box(x - 6, y + 1, 3, 2, "#283345");
  } else {
    box(x - 7, y - 2, 14, 4, "#538aa6");
    for (let i = -6; i <= 6; i += 2) {
      box(x + i, y - 2, 2, 4 + (i % 4 ? 1 : 0), i % 4 ? "#c0e6ef" : "#fffbe2");
    }
    box(x - 4, y - 4, 9, 3, "#279db9");
    if (!p.go && stroke < -0.25) {
      box(20, 1, 5, 1, "#fff");
      box(22, -1, 1, 5, "#fff");
    }
  }
  const height = y + 12;
  for (let i = 0; i <= height; i++) {
    const shaft = hand + (x - hand) * i / height;
    box(shaft - 1, i - 15, 3, 1, "#354259");
    box(shaft, i - 15, 1, 1, steel);
    if (vacuum && i >= height * 0.32 && i <= height * 0.8) {
      box(shaft - 3, i - 15, 7, 1, INK);
      box(shaft - 2, i - 15, 5, 1, "#df423b");
      box(shaft - 1, i - 15, 1, 1, "#ff9971");
    }
  }
  box(5, -15, hand - 4, 3, p.look.shirt2);
  box(hand - 1, -15, 3, 3, p.look.skin);
  c.restore();
}
