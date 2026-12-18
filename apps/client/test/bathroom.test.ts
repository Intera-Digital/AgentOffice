import assert from "node:assert/strict";
import test from "node:test";
import { createCanvas } from "@napi-rs/canvas";
import { buildLayout, layoutView } from "../../server/src/sim/layout.ts";
import { buildFloor, furnitureSprite, liftRoof, wcSideSprite } from "../ui/src/gfx/furniture.ts";
import { iso } from "../ui/src/gfx/iso.ts";

test("WC partitions are open on top and the side wall leaves the lift intact", t => {
  // Supply the canvas factory used by the pixel-art sprite cache.
  const original = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", {
    configurable: true, value: { createElement: () => createCanvas(1, 1) },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "document", original);
    else Reflect.deleteProperty(globalThis, "document");
  });

  const stall = furnitureSprite("stall")!;
  const [cx, cy] = iso(1, -0.9, 44);
  const pixel = stall.img.getContext("2d")!.getImageData(Math.round(cx) - stall.x, Math.round(cy) - stall.y, 1, 1);
  assert.deepEqual([...pixel.data], [83, 133, 137, 255], "the rear partition is visible through the open top");
  for (const reception of [false, true]) {
    const layout = buildLayout([], 0, { stalls: 3, reception });
    const floor = buildFloor(layoutView(layout));
    const c = floor.img.getContext("2d")!;
    c.resetTransform();
    const lift = layout.items.find(i => i.k === "lift")!;
    const [lx, ly] = iso(lift.x, lift.y);
    const snapshot = () => c.getImageData(floor.ox + Math.round(lx), floor.oy + Math.round(ly) - 52, 27, 65).data;
    const before = snapshot();
    for (const it of layout.items) {
      if (it.k !== "wall" || !it.fullHeight || it.dir !== 1) continue;
      const s = wcSideSprite(it.len);
      const [x, y] = iso(it.x, it.y);
      c.drawImage(s.img, floor.ox + Math.round(x) + s.x, floor.oy + Math.round(y) + s.y);
    }
    const roof = liftRoof(layout)!;
    c.drawImage(roof.img, floor.ox + roof.x, floor.oy + roof.y);
    const [x, y] = iso(lift.x + 1, lift.y - 3, 66);
    const centre = c.getImageData(floor.ox + Math.round(x), floor.oy + Math.round(y), 1, 1);
    assert.deepEqual([...centre.data], [148, 156, 165, 255], "a grey panel covers the shaft");
    assert.deepEqual(snapshot(), before, "the lift doors and indicator remain visible");
  }
});
