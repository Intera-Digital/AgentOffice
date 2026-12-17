import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { generateAgent, normaliseConfig, resolveLook } from "../src/config/schema.ts";
import { ConfigStore } from "../src/config/store.ts";
import { Hub } from "../src/hub.ts";
import { buildLayout } from "../src/sim/layout.ts";
import { makeRouter } from "../src/sim/router.ts";
import { Office } from "../src/sim/office.ts";
import { seededRandom } from "../src/util/random.ts";
import { hasPerk, levelFor, nextPerk, PERKS, XP, xpForLevel } from "@agent-office/protocol";

const quiet = { info() {}, warn() {}, error() {} };

function setup(yaml?: string) {
  const dir = mkdtempSync(join(tmpdir(), "agent-office-"));
  const path = join(dir, "office.yaml");
  if (yaml) writeFileSync(path, yaml);
  const store = new ConfigStore(path);
  store.load();
  const office = new Office({ name: "Test", timezone: "UTC", speed: 2, cats: false, random: seededRandom("t") });
  const hub = new Hub(store, office, quiet);
  return { path, store, office, hub };
}

test("generated looks are deterministic per agent key", () => {
  const a = generateAgent("dummy:ada", { source: "dummy" });
  const b = generateAgent("dummy:ada", { source: "dummy" });
  const c = generateAgent("dummy:bob", { source: "dummy" });
  assert.deepEqual(a.look, b.look);
  assert.deepEqual(a.traits, b.traits);
  assert.notDeepEqual(a.look, c.look);
});

test("palette names and hex colours resolve; partial looks are filled in", () => {
  const look = resolveLook("x:y", { shirt: "teal", hair: "#123456" });
  assert.equal(look.shirt, "#3c7d6e");
  assert.equal(look.hair, "#123456");
  assert.match(look.hair2, /^#[0-9a-f]{6}$/);
  assert.ok(look.skin && look.style);
});

test("bad config values warn instead of failing", () => {
  const warnings: string[] = [];
  const cfg = normaliseConfig({ agents: { "s:a": { look: { shirt: "tartan", hairStyle: "afro" }, traits: ["Unknown"] } } }, (w) => warnings.push(w));
  assert.equal(cfg.agents["s:a"].name, "a");
  assert.equal(cfg.agents["s:a"].source, "s");
  assert.equal(cfg.agents["s:a"].look?.shirt, undefined);
  assert.equal(warnings.length, 3);
});

test("new agents are written to the YAML, keeping comments", () => {
  const { path, store, hub } = setup("# my office\noffice:\n  name: Mine # inline\nagents: {}\n");
  const res = hub.ingest({ source: "cc", events: [{ type: "agent.hello", agent: "a1", name: "Ada", role: "Reviewer" }] }, 1000);
  assert.deepEqual(res, { ok: true, accepted: 1 });
  store.writeNow();
  const text = readFileSync(path, "utf8");
  assert.match(text, /# my office/);
  assert.match(text, /# inline/);
  assert.match(text, /cc:a1:\n\s+name: Ada/);
  assert.match(text, /look: \{ skin:/);
});

test("the YAML wins over what a connector says later", () => {
  const { hub, office } = setup("agents:\n  cc:a1:\n    name: Custom\n    team: Ops\n");
  hub.ingest({ source: "cc", events: [{ type: "agent.hello", agent: "a1", name: "Ada", team: "Dev" }] }, 1000);
  const person = office.init().people[0];
  assert.equal(person.name, "Custom");
  assert.equal(person.team, "Ops");
});

test("unknown agents are refused when auto-registration is off", () => {
  const { hub } = setup("connectors:\n  autoRegister: false\n");
  const res = hub.ingest({ source: "cc", events: [{ type: "agent.status", agent: "x", state: "working" }] }, 1000);
  assert.equal(res.accepted, 0);
  assert.match(res.errors![0], /unknown agent/);
});

test("invalid events are reported per event; valid ones still apply", () => {
  const { hub } = setup();
  const res = hub.ingest({
    source: "cc",
    events: [
      { type: "agent.status", agent: "a", state: "working", task: { id: 1, title: "Do it" } },
      { type: "agent.status", agent: "a", state: "dancing" },
      { type: "nope", agent: "a" },
    ],
  }, 1000);
  assert.equal(res.accepted, 1);
  assert.equal(res.errors!.length, 2);
});

test("status changes drive feed, XP and the roster", () => {
  const { hub, office } = setup();
  const patches: unknown[] = [];
  office.on((p) => patches.push(p));
  office.tick(1000);
  hub.ingest({ source: "cc", events: [{ type: "agent.status", agent: "a", state: "working", task: { id: "t", title: "Thing" } }], present: ["a", "b"] }, 1001);
  hub.ingest({ source: "cc", events: [{ type: "task.done", agent: "a", task: { id: "t", title: "Thing" } }, { type: "agent.status", agent: "a", state: "idle" }] }, 1002);
  office.tick(1002);
  const init = office.init();
  const a = init.people.find((p) => p.id === "cc:a")!;
  assert.equal(a.done, 1);
  assert.equal(a.ok, 1);
  assert.equal(a.xp, XP.task + XP.run);
  assert.equal(init.totals.done, 1);
  assert.ok(init.feed.some((f) => f.type === "done"));
  assert.ok(!init.feed.some((f) => f.type === "finished"), "task.done should not be announced twice");
  // Roster without b: b walks out.
  hub.ingest({ source: "cc", events: [], present: ["a"] }, 1003);
  assert.equal(office.init().people.find((p) => p.id === "cc:b")!.st, "leaving");
});

test("a hand-off isn't also announced as wrapped up", () => {
  const { hub, office } = setup();
  office.tick(1000);
  const task = { id: "t", title: "Thing" };
  hub.ingest({ source: "cc", events: [{ type: "agent.status", agent: "a", state: "working", task }, { type: "agent.status", agent: "b", state: "idle" }] }, 1001);
  hub.ingest({ source: "cc", events: [{ type: "task.handoff", agent: "a", to: "b", task }, { type: "agent.status", agent: "a", state: "idle" }] }, 1002);
  const feed = office.init().feed;
  assert.ok(feed.some((f) => f.type === "handoff"));
  assert.ok(!feed.some((f) => f.type === "finished"));
});

test("levels follow the XP curve and each perk has its own level", () => {
  for (let level = 1; level < 20; level++) {
    assert.equal(levelFor(xpForLevel(level)), level);
    assert.equal(levelFor(xpForLevel(level + 1) - 1), level);
  }
  const levels = PERKS.map((p) => p.level);
  assert.deepEqual(levels, [...new Set(levels)].sort((a, b) => a - b), "one perk per level, in order");
  assert.ok(!hasPerk(4, "screen2") && hasPerk(5, "screen2") && hasPerk(30, "screen2"));
  assert.equal(nextPerk(5)?.id, "chair");
  assert.equal(nextPerk(99), null);
});

test("finishing tasks levels agents up and announces their desk upgrades", () => {
  const { hub, office } = setup();
  office.tick(1000);
  const done = (n: number) => ({ type: "task.done" as const, agent: "a", task: { id: `t${n}`, title: `Task ${n}` } });
  hub.ingest({ source: "cc", events: [done(1), done(2)] }, 1001); // 40 XP: level 2
  let feed = office.init().feed.filter((f) => f.type === "level");
  assert.equal(feed.length, 1);
  assert.equal(feed[0].text, `${office.init().people[0].name} reached level 2 and earned a coffee mug`);
  // A connector repeating itself earns nothing more.
  hub.ingest({ source: "cc", events: [done(2)] }, 1002);
  assert.equal(office.init().people[0].xp, 2 * XP.task);
  // Each level on the way announces its own upgrade.
  hub.ingest({ source: "cc", events: Array.from({ length: 18 }, (_, i) => done(10 + i)) }, 1003); // 400 XP: level 5
  feed = office.init().feed.filter((f) => f.type === "level");
  assert.deepEqual(feed.slice(0, 3).map((f) => f.text.replace(/^.* reached /, "")), [
    "level 5 and earned a second monitor",
    "level 4 and earned a desk plant",
    "level 3 and earned a desk lamp",
  ]);
  assert.equal(feed[0].big, true);
});

test("working earns XP by the minute, but not while the server stalls", () => {
  const { hub, office } = setup();
  office.tick(1000);
  hub.ingest({ source: "cc", events: [{ type: "agent.status", agent: "a", state: "working" }] }, 1000);
  for (let t = 1000; t <= 1000 + 150; t += 0.2) office.tick(t); // 2½ minutes
  assert.equal(office.init().people[0].xp, 2 * XP.minute);
  office.tick(1000 + 150 + 3600); // an hour-long gap counts as at most a few seconds
  assert.equal(office.init().people[0].xp, 2 * XP.minute);
});

test("the office grows with the number of agents", () => {
  const sizes = [1, 12, 40, 150].map((n) => {
    const slots = Array.from({ length: n }, (_, i) => `a${i}`);
    const pods = [];
    for (let i = 0; i < slots.length; i += 12) pods.push({ key: `p${i}`, name: `Team ${i}`, slots: slots.slice(i, i + 12) });
    const layout = buildLayout(pods);
    assert.equal(Object.keys(layout.desks).length, n);
    return layout.W * layout.D;
  });
  for (let i = 1; i < sizes.length; i++) assert.ok(sizes[i] > sizes[i - 1], `area should grow: ${sizes}`);
});

test("every desk can be reached from the lift", () => {
  const slots = Array.from({ length: 30 }, (_, i) => `a${i}`);
  const layout = buildLayout([{ key: "x", name: "X", slots: slots.slice(0, 12) }, { key: "y", name: "Y", slots: slots.slice(12) }]);
  const route = makeRouter(layout);
  for (const desk of Object.values(layout.desks)) {
    const path = route(...layout.lift, ...desk.seat);
    const end = path.at(-1)!;
    assert.deepEqual(end, desk.seat);
    assert.ok(path.length >= 2);
  }
});
