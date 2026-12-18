import { test } from "node:test";
import assert from "node:assert/strict";
import { choose, IdleDirector } from "../ui/src/idle.ts";
import type { Person } from "../ui/src/world.ts";

function desk(id: string, px: number) {
  return { id, px, py: 80, st: "idle", pose: "sit", act: "At their desk" } as Person;
}

test("longer breaks unlock new activities and favourites are weighted", () => {
  function draws(age: number) {
    return Array.from({ length: 1000 }, (_, i) => choose(age, "game", () => i / 1000));
  }
  assert.ok(!draws(29).includes("phone"));
  assert.ok(draws(30).includes("phone"));
  assert.ok(!draws(119).includes("game"));
  const games = draws(120);
  assert.ok(games.filter(a => a === "game").length > games.filter(a => a === "book").length * 5);
  assert.ok(!games.includes("sleep"));
  assert.ok(draws(300).includes("sleep"));
});

test("social actions survive person updates and end when a partner leaves", () => {
  const d = new IdleDirector();
  const people = new Map([["a", desk("a", 0)], ["b", desk("b", 70)]]);
  d.update(people, 1, () => 0);
  d.update(people, 3, () => 0);
  assert.equal(d.active.get("a")?.partner, "b");
  people.set("b", desk("b", 70));
  d.update(people, 4);
  assert.equal(d.active.get("b")?.reply, true);
  people.delete("b");
  d.update(people, 5);
  assert.equal(d.active.size, 0);
});

test("work interrupts gaming and reduced motion clears animations", () => {
  const d = new IdleDirector();
  const p = desk("f", 0);
  const people = new Map([[p.id, p]]);
  d.update(people, 1);
  d.update(people, 125, () => .99);
  assert.equal(d.active.get(p.id)?.action, "game");
  p.st = "working";
  d.update(people, 126);
  assert.equal(d.active.get(p.id)?.action, "hide");
  d.update(people, 126.4);
  assert.equal(d.active.size, 0);
  p.st = "idle";
  d.update(people, 130);
  assert.equal(d.active.size, 1);
  d.update(people, 0);
  assert.equal(d.active.size, 0);
});
