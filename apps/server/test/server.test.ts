import { previewLook, randomAppearance } from "@agent-office/protocol/appearance";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { generateAgent, normaliseConfig, resolveLook } from "../src/config/schema.ts";
import { ConfigStore } from "../src/config/store.ts";
import { Hub } from "../src/hub.ts";
import { buildLayout, roomsFor } from "../src/sim/layout.ts";
import { makeRouter } from "../src/sim/router.ts";
import { Office, type OfficeSettings } from "../src/sim/office.ts";
import { seasonFor } from "../src/sim/season.ts";
import { mergePersonas, personaForRole } from "../src/appearance/personas.ts";
import { parse as parseYaml } from "yaml";
import { PERSONALITY_TAGS, TRAITS } from "../src/appearance/personality.ts";
import { seededRandom } from "../src/util/random.ts";
import { conversationPercent, hasPerk, levelFor, nextPerk, PERKS, XP, xpForLevel, type Point } from "@agent-office/protocol";

const quiet = { info() {}, warn() {}, error() {} };

function setup(yaml?: string) {
  const dir = mkdtempSync(join(tmpdir(), "agent-office-"));
  const path = join(dir, "office.yaml");
  if (yaml) writeFileSync(path, yaml);
  const store = new ConfigStore(path);
  store.load();
  const office = new Office({ name: "Test", timezone: "UTC", speed: 2, pet: "none", random: seededRandom("t") });
  const hub = new Hub(store, office, quiet);
  return { path, store, office, hub };
}

test("Ops responds to outages and finishes each repair at the site's rack", () => {
  const { office } = setup("uptimeKumaToken: test");
  office.tick(1000);
  const ops = () => office.init().people.find(p => p.id === "@ops")!;
  assert.ok(ops().seat);
  office.heartbeat("1", "Site", false, 1000);
  assert.equal(ops().icon, "alert");
  office.heartbeat("1", "Site", true, 1001);
  assert.equal(office.monitors[0].state, "repairing");
  office.heartbeat("1", "Site", false, 1002);
  office.heartbeat("1", "Site", true, 1001);
  for (let t = 1001; t < 1040; t++) office.tick(t);
  assert.equal(office.monitors[0].state, "down");
  office.heartbeat("1", "Site", true, 1040);
  office.heartbeat("1", "Site", true, 1040);
  for (let t = 1040; t < 1100; t++) office.tick(t);
  assert.equal(office.monitors[0].state, "up");
  assert.equal(ops().pose, "sit");
});

test("ten sites get distinct reachable racks and the eleventh cannot displace one", () => {
  const { office } = setup("uptimeKumaToken: test");
  const layout = buildLayout([], 0, { reception: true });
  const racks = layout.items.filter(it => it.k === "rack");
  const route = makeRouter(layout);
  let from = layout.lift;
  for (let i = 0; i < 10; i++) {
    assert.ok(office.heartbeat(String(i), "Site " + i, true, 1000));
    assert.equal(office.monitors[i].slot, racks[i].rack);
    const to = layout.servers.spots[i];
    const path = route(...from, ...to);
    assert.deepEqual(path.at(-1), to);
    for (let k = 1; k < path.length; k++) {
      const [ax, ay] = path[k-1];
      const [bx, by] = path[k];
      const steps = Math.ceil(Math.hypot(bx-ax, by-ay) * 20);
      for (let j = 1; j <= steps; j++) {
        const x = ax + (bx-ax) * j / steps, y = ay + (by-ay) * j / steps;
        assert.ok(racks.every(r => x < r.x || x > r.x + 0.75 || y < r.y || y > r.y + 0.8));
      }
    }
    from = to;
  }
  assert.equal(office.heartbeat("extra", "Extra", true, 1001), false);
  assert.ok(office.heartbeat("9", "Site 9", false, 1002));
});

test("returning runners keep their first name and new runners avoid saved names", () => {
  const { hub, office } = setup("agents:\n  github:runner-1: { name: Ada, source: github }\n");
  hub.ingest({ source: "github", events: [
    { type: "agent.hello", agent: "runner-1", name: "Pax", uniqueName: true },
    { type: "agent.hello", agent: "runner-2", name: "Ada", uniqueName: true },
  ] }, 1000);
  assert.equal(find(office, "github:runner-1")?.name, "Ada");
  assert.equal(find(office, "github:runner-2")?.name, "Ada 2");
});

test("generated looks are deterministic per agent key", () => {
  const a = generateAgent("dummy:ada", { source: "dummy" });
  const b = generateAgent("dummy:ada", { source: "dummy" });
  const c = generateAgent("dummy:bob", { source: "dummy" });
  assert.deepEqual(a.look, b.look);
  assert.deepEqual(a.traits, b.traits);
  assert.notDeepEqual(a.look, c.look);
});

test("generated personalities have two or three distinct, compatible tags", () => {
  const sizes = new Set<number>();
  const seen = new Set<string>();
  for (let i = 0; i < 300; i++) {
    const tags = generateAgent(`dummy:${i}`, { source: "dummy" }).traits!;
    sizes.add(tags.length);
    assert.equal(new Set(tags).size, tags.length);
    assert.ok(!(tags.includes("Quiet") && tags.includes("Loud")));
    assert.ok(!(tags.includes("Coffee addict") && tags.includes("Tea, never coffee")));
    for (const tag of tags) seen.add(tag);
  }
  assert.deepEqual(sizes, new Set([2, 3]));
  assert.deepEqual(seen, new Set(Object.keys(PERSONALITY_TAGS)));
});

test("startup replaces legacy personalities once and preserves current tags and unrelated settings", () => {
  const { path, store } = setup(`agents:
  cc:a: { personality: "Likes tea", persona: coder, name: Ada } # keep this
  cc:b: { traits: "Coffee addict" }
  cc:c: { traits: [Professional napper, Bookworm], hidden: true }
  cc:d: { traits: [Quiet, Friendly] }
  cc:e: { traits: [Quiet, Daydreamer] }
`);
  const text = readFileSync(path, "utf8");
  const saved = parseYaml(text).agents;
  assert.match(text, /# keep this/);
  assert.equal(saved["cc:a"].personality, undefined);
  assert.equal(saved["cc:a"].persona, "coder");
  assert.equal(saved["cc:a"].name, "Ada");
  assert.equal(saved["cc:c"].hidden, true);
  assert.deepEqual(saved["cc:d"].traits, ["Quiet", "Friendly"]);
  assert.ok(saved["cc:e"].traits.includes("Quiet"));
  for (const [key, agent] of Object.entries(store.config.agents)) {
    assert.deepEqual(saved[key].traits, agent.traits);
    assert.ok([2, 3].includes(agent.traits!.length));
    assert.ok(agent.traits!.every(tag => Object.hasOwn(PERSONALITY_TAGS, tag)));
  }
  new ConfigStore(path).load();
  assert.equal(readFileSync(path, "utf8"), text);
});

test("conversation odds reflect both personalities regardless of arrival order", () => {
  assert.equal(conversationPercent([], []), 50);
  assert.equal(conversationPercent(["Custom"], ["Custom"]), 50);
  for (const tag of Object.keys(TRAITS)) {
    assert.notEqual(conversationPercent([tag], []), 50, tag);
  }
  assert.equal(conversationPercent(["Quiet"], ["Loud"]), 30);
  assert.equal(conversationPercent(["Loud"], ["Quiet"]), 30);
  assert.equal(conversationPercent(["Lazy"], ["Lazy"]), 46);
  assert.equal(conversationPercent(["Friendly", "Patient"], ["Patient", "Friendly"]), 75);
  assert.equal(conversationPercent(["Grumpy", "Loud"], ["Lazy", "Quiet"]), 25);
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

test("waiting for you pauses a run rather than finishing it", () => {
  const { hub, office } = setup();
  office.tick(1000);
  const task = { id: "t", title: "Deploy" };
  const st = (state: string, extra = {}) => ({ type: "agent.status" as const, agent: "a", state: state as "working", task, ...extra });
  hub.ingest({ source: "cc", events: [st("working"), st("waiting", { ask: { id: "q", title: "Allow Bash?" } }), st("working"), st("idle")] }, 1001);
  const { feed, people } = office.init();
  assert.deepEqual(feed.map((f) => f.type).reverse().filter((t) => t !== "hired"), ["started", "waiting", "finished"]);
  assert.equal(people[0].ok, 1, "one run, not two");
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

// ─── Meeting rooms ───────────────────────────────────────────────────────────

const teamOf = (n: number, prefix = "a") => {
  const slots = Array.from({ length: n }, (_, i) => `${prefix}${i}`);
  const pods = [];
  for (let i = 0; i < slots.length; i += 12) pods.push({ key: `${prefix}${i}`, name: `Team ${i}`, slots: slots.slice(i, i + 12) });
  return pods;
};
const overlaps = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) =>
  a.x < b.x + b.w - 1e-6 && b.x < a.x + a.w - 1e-6 && a.y < b.y + b.h - 1e-6 && b.y < a.y + a.h - 1e-6;

test("there's a meeting room for every four agents, built on outside the right-hand wall, glass towards the office", () => {
  for (const n of [1, 4, 5, 14, 30, 61]) {
    const layout = buildLayout(teamOf(n), roomsFor(n), { reception: true });
    assert.equal(layout.rooms.length, Math.ceil(n / 4), `${n} agents`);
    const hall = layout.areas.find((a) => a.kind === "hall")!;
    const lift = layout.items.find((it) => it.k === "lift")!;
    const onRight = layout.rooms.filter((r) => Math.abs(r.x - (hall.x + hall.w)) < 1e-6);
    assert.ok(onRight.length >= layout.rooms.length / 2, `${n} agents: most rooms are down the right-hand wall`);
    for (const room of layout.rooms) {
      const right = onRight.includes(room);
      assert.ok(right || Math.abs(room.y - (hall.y + hall.h)) < 1e-6, `${room.name} is built on outside the right or front wall`);
      assert.ok(right ? room.y >= hall.y && room.y + room.h <= hall.y + hall.h + 1e-6 : room.x >= hall.x && room.x + room.w <= hall.x + hall.w + 1e-6, `${room.name} is along the wall`);
      assert.ok(room.x + room.w <= layout.W + 1e-6 && room.y + room.h <= layout.D + 1e-6, `${room.name} is inside the plan`);
      assert.ok(!overlaps(room, layout.servers), `${room.name} clear of the server room`);
      for (const pod of layout.pods) assert.ok(!overlaps(room, { x: pod.x - 1.5, y: pod.y - 1.5, w: pod.w + 3, h: pod.h + 3 }), `${room.name} leaves a corridor by ${pod.name}`);
      assert.ok(!overlaps(room, layout.study), `${room.name} clear of your office`);
      // Glass all round, except for a door onto the office.
      const panels = layout.items.filter((it) => it.k === "glass");
      const wall = (dir: number, at: number, from: number, to: number) =>
        panels.filter((g) => g.dir === dir && Math.abs((dir ? g.x : g.y) - at) < 1e-6 && (dir ? g.y : g.x) >= from - 1e-6 && (dir ? g.y : g.x) < to - 1e-6)
          .reduce((sum, g) => sum + g.len!, 0);
      const top = wall(0, room.y, room.x, room.x + room.w);
      const bottom = wall(0, room.y + room.h, room.x, room.x + room.w);
      const left = wall(1, room.x, room.y, room.y + room.h);
      const far = wall(1, room.x + room.w, room.y, room.y + room.h);
      const door = right ? left : top;
      const full = right ? [top, bottom, far].every((g, i) => Math.abs(g - (i < 2 ? room.w : room.h)) < 0.01) : [left, far, bottom].every((g, i) => Math.abs(g - (i < 2 ? room.h : room.w)) < 0.01);
      assert.ok(full, `${room.name} has glass on three sides`);
      const side = right ? room.h : room.w;
      assert.ok(door > side - 1.5 && door < side - 1, `${room.name} has a door onto the office (${door})`);
      for (const other of layout.rooms) if (other !== room) assert.ok(!overlaps(room, other), `${room.name} clear of ${other.name}`);
    }
    assert.ok(lift.x + 2.6 <= layout.W, "the lift is on the wall");
  }
});

test("the lift and your office are always there, at opposite ends of the back wall", () => {
  for (const n of [0, 1, 3, 14, 40]) {
    for (const season of [null, "christmas"] as const) {
      for (const reception of [true, false]) {
        const layout = buildLayout(n ? teamOf(n) : [], roomsFor(n), { season, reception });
        const at = `${n} agents, ${season ?? "no season"}, ${reception ? "reception" : "no reception"}`;
        const lift = layout.items.find((it) => it.k === "lift")!;
        assert.ok(lift && lift.x >= 0 && lift.x + 2.6 <= layout.W, `${at}: the lift is on the wall`);
        for (const it of layout.items) assert.ok(it.x <= layout.W && it.y <= layout.D, `${at}: ${it.k} is inside`);
        const hall = layout.areas.find((a) => a.kind === "hall")!;
        assert.ok(Math.abs(layout.study.x + layout.study.w - hall.x) < 1e-6, `${at}: your office is built on outside the left wall`);
        assert.ok(Math.abs(layout.door[0] - hall.x) < 1e-6 && layout.door[1] > layout.study.y && layout.door[1] < layout.study.y + layout.study.h, `${at}: your door is in the wall between`);
        assert.ok(lift.x - layout.door[0] > 8, `${at}: your door is well away from the way in`);
        if (reception) {
          const desk = layout.items.find((it) => it.k === "reception")!;
          assert.ok(Math.abs(desk.x + 1.1 - (lift.x + 0.85)) < 3.5, `${at}: reception is by the lift`);
        }
        for (const pod of layout.pods) assert.ok(!overlaps(layout.study, { x: pod.x - 1, y: pod.y - 1, w: pod.w + 2, h: pod.h + 2 }), `${at}: ${pod.name} clear of your office`);
      }
    }
  }
});

test("you sit at your desk in your office, working away, and say nothing", () => {
  const { office } = staffed();
  const { layout } = office.init();
  const desk = layout.items.find((it) => it.k === "desk" && it.agent === "office:owner")!;
  const S = layout.study!;
  assert.ok(desk && desk.x > S.x && desk.x < S.x + S.w && desk.y > S.y && desk.y < S.y + S.h, "your desk is in your office");
  assert.equal(layout.items.filter((it) => it.k === "shelf" && it.x < S.x + 1 && it.y > S.y && it.y < S.y + S.h).length, 3, "bookshelves behind you");
  for (let t = 1000; t < 1000 + 1800; t += 1) {
    office.tick(t);
    const me = find(office, "office:owner")!;
    assert.equal(me.pose, "type");
    assert.ok(!me.say && (!me.icon || me.icon === "heart"), `you said nothing (${me.say ?? me.icon})`);
    assert.ok(!me.path && near([me.x, me.y], [desk.x - 0.7, desk.y + 0.9]), "at your desk");
  }
});

test("agents waiting on you queue outside your office door", () => {
  const { hub, office } = staffed();
  hub.ingest({ source: "cc", events: [{ type: "agent.hello", agent: "w", team: "T" }, { type: "agent.status", agent: "w", state: "waiting", ask: "Deploy?" }] }, 1000);
  run(office, 1000, 60);
  const { layout } = office.init();
  const at = dest(find(office, "cc:w")!);
  assert.ok(Math.abs(at[1] - layout.door[1]) < 0.5 && at[0] > layout.door[0] && at[0] - layout.door[0] < 1.2, `at your door (${at})`);
});

test("every meeting place can be reached from every desk", () => {
  const layout = buildLayout(teamOf(30), roomsFor(30));
  const route = makeRouter(layout);
  const desks = Object.values(layout.desks);
  for (const room of layout.rooms) {
    assert.equal(room.places.length, 8);
    for (const [i, place] of room.places.entries()) {
      const from = desks[i % desks.length].seat;
      const path = route(...from, ...place.at);
      assert.deepEqual(path.at(-1), place.at, `${room.name} place ${i}`);
    }
  }
});

/** Where someone is headed (or standing), once they've had time to get there. */
function settle(office: Office, from: number, seconds = 60) {
  for (let t = from; t <= from + seconds; t += 0.5) office.tick(t);
  const { people, layout } = office.init();
  const inRoom = (id: string) => {
    const p = people.find((q) => q.id === id)!;
    const [x, y] = p.path ? p.path.at(-1)! : [p.x, p.y];
    return layout.rooms?.find((r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h)?.name ?? null;
  };
  return { people, inRoom };
}

test("a deskless helper meets their idle host and leaves the host's desk reserved", () => {
  const { hub, office } = setup();
  office.tick(1000);
  hub.ingest({ source: "cc", events: [
    { type: "agent.hello", agent: "main", name: "Main" },
    { type: "agent.hello", agent: "helper", reportsTo: "main", meetingHelper: true },
  ] }, 1000);
  const { inRoom, people } = settle(office, 1000);
  assert.ok(inRoom("cc:main"));
  assert.equal(inRoom("cc:helper"), inRoom("cc:main"));
  assert.equal(people.find(p => p.id === "cc:helper")?.seat, null);
  assert.ok(!office.init().layout.items.some(item => item.k === "desk" && item.agent === "cc:helper"));
  hub.ingest({ source: "cc", events: [{ type: "agent.bye", agent: "helper" }] }, 1061);
  assert.equal(settle(office, 1061).inRoom("cc:main"), null);
  assert.ok(office.init().layout.items.some(item => item.k === "desk" && item.agent === "cc:main"));
});

test("agents working together meet in a room, then go back to their desks", () => {
  const { hub, office } = setup();
  office.tick(1000);
  const hello = (agent: string) => ({ type: "agent.hello" as const, agent, name: agent, team: "T" });
  hub.ingest({ source: "cc", events: ["main", "helper", "c", "d", "e"].map(hello) }, 1000);
  // A subagent says who it's working with; "c" and "d" share a task.
  hub.ingest({ source: "cc", events: [
    { type: "agent.status", agent: "main", state: "working", task: { id: "t1", title: "Fix login" } },
    { type: "agent.status", agent: "helper", state: "working", task: { id: "h1", title: "Explore" }, with: ["main"] },
    { type: "agent.status", agent: "c", state: "working", task: { id: "t2", title: "Ship it" } },
    { type: "agent.status", agent: "d", state: "working", task: { id: "t2", title: "Ship it" } },
    { type: "agent.status", agent: "e", state: "working", task: { id: "t3", title: "Alone" } },
  ] }, 1001);
  let { inRoom, people } = settle(office, 1001);
  assert.ok(inRoom("cc:main") && inRoom("cc:main") === inRoom("cc:helper"), "main and helper share a room");
  assert.ok(inRoom("cc:c") && inRoom("cc:c") === inRoom("cc:d"), "c and d share a room");
  assert.notEqual(inRoom("cc:main"), inRoom("cc:c"), "two meetings, two rooms");
  assert.equal(inRoom("cc:e"), null, "working alone stays at the desk");
  assert.match(people.find((p) => p.id === "cc:helper")!.act, /^Room \d with main · Explore$/);
  assert.deepEqual(
    office.init().feed.filter((f) => f.type === "meeting").map((f) => f.text).sort(),
    [`c and d are meeting in ${inRoom("cc:c")}`, `main and helper are meeting in ${inRoom("cc:main")}`].sort(),
  );

  // A pause for permission breaks the meeting up for a moment; it isn't announced again.
  hub.ingest({ source: "cc", events: [{ type: "agent.status", agent: "helper", state: "waiting", ask: { id: "q", title: "Allow Bash?" } }] }, 1062);
  settle(office, 1062, 5);
  hub.ingest({ source: "cc", events: [{ type: "agent.status", agent: "helper", state: "working", task: { id: "h1", title: "Explore" }, with: ["main"] }] }, 1067);
  settle(office, 1067, 5);
  assert.equal(office.init().feed.filter((f) => f.type === "meeting").length, 2);

  // The helper finishes: the meeting's over and both go back to their desks.
  hub.ingest({ source: "cc", events: [{ type: "agent.status", agent: "helper", state: "idle" }] }, 1072);
  ({ inRoom, people } = settle(office, 1072, 30));
  assert.equal(inRoom("cc:main"), null);
  const main = people.find((p) => p.id === "cc:main")!;
  assert.deepEqual(main.path ? main.path.at(-1) : [main.x, main.y], main.seat, "main is back at their desk");
  assert.equal(main.act, "Fix login");
  assert.ok(inRoom("cc:c"), "the other meeting carries on");
});

test("when every room is busy, collaborators work from their desks", () => {
  const { hub, office } = setup();
  office.tick(1000);
  const ids = ["a", "b", "c", "d"]; // four agents: one room
  hub.ingest({ source: "cc", events: ids.map((agent) => ({ type: "agent.hello" as const, agent, name: agent, team: "T" })) }, 1000);
  hub.ingest({ source: "cc", events: [
    { type: "agent.status", agent: "a", state: "working", with: ["b"] },
    { type: "agent.status", agent: "b", state: "working" },
    { type: "agent.status", agent: "c", state: "working", with: ["d"] },
    { type: "agent.status", agent: "d", state: "working" },
  ] }, 1001);
  const { inRoom } = settle(office, 1001);
  assert.ok(inRoom("cc:a") && inRoom("cc:a") === inRoom("cc:b"));
  assert.equal(inRoom("cc:c"), null);
  assert.equal(inRoom("cc:d"), null);
});

test("a hand-off is talked over in a meeting room for a little while", () => {
  const { hub, office } = setup();
  office.tick(1000);
  hub.ingest({ source: "cc", events: ["a", "b"].map((agent) => ({ type: "agent.hello" as const, agent, name: agent, team: "T" })) }, 1000);
  hub.ingest({ source: "cc", events: [{ type: "task.handoff", agent: "a", to: "b", task: { id: "t", title: "Review" } }] }, 1001);
  let { inRoom } = settle(office, 1001, 15);
  assert.ok(inRoom("cc:a") && inRoom("cc:a") === inRoom("cc:b"));
  ({ inRoom } = settle(office, 1016, 40));
  assert.equal(inRoom("cc:a"), null);
  assert.equal(inRoom("cc:b"), null);
});

// ─── Office life ─────────────────────────────────────────────────────────────

/** An office with a manager (generated into the YAML on first load) and the given settings. */
function staffed(yaml?: string, extra: Partial<OfficeSettings> = {}) {
  const env = setup(yaml);
  env.office.setOffice({ ...env.hub.settings(env.store.config, "UTC"), ...extra });
  env.office.tick(1000);
  return env;
}
const find = (office: Office, id: string) => office.init().people.find((p) => p.id === id);
const dest = (p: { path: Point[] | null; x: number; y: number }): Point => (p.path ? p.path.at(-1)! : [p.x, p.y]);
const near = (a: Point, b: Point, d = 0.3) => Math.hypot(a[0] - b[0], a[1] - b[1]) < d;
function run(office: Office, from: number, seconds: number, step = 0.25) {
  for (let t = from; t <= from + seconds; t += step) office.tick(t);
}

test("a new office hires a manager into office.yaml once, and keeps them", () => {
  const { path, store, office } = staffed();
  store.writeNow();
  const text = readFileSync(path, "utf8");
  const name = store.config.office.manager && store.config.office.manager.name;
  assert.ok(name);
  assert.match(text, new RegExp(`manager:\\n\\s+name: ${name}`));
  const m = find(office, "office:manager")!;
  assert.equal(m.kind, "manager");
  assert.equal(m.role, "Office manager");
  // Loading again keeps the same manager.
  const again = new ConfigStore(path);
  again.load();
  assert.deepEqual(again.config.office.manager, store.config.office.manager);
  // And `manager: false` means nobody at reception.
  const { office: empty } = staffed("office:\n  manager: false\n");
  assert.equal(find(empty, "office:manager"), undefined);
  assert.ok(!empty.init().layout.items.some((it) => it.k === "reception"));
});

test("the manager stands behind a reception desk by the lift", () => {
  const { office } = staffed();
  const { layout } = office.init();
  const desk = layout.items.find((it) => it.k === "reception")!;
  const lift = layout.items.find((it) => it.k === "lift")!;
  assert.ok(desk);
  assert.ok(Math.abs(desk.x + 1.1 - (lift.x + 0.85)) < 3.5, "next to the lift");
  const m = find(office, "office:manager")!;
  assert.ok(near(dest(m), [desk.x + 1.1, lift.y + 0.75]), "behind the counter");
});

test("newcomers check in with the manager for two seconds, then go to their desk", () => {
  const { hub, office } = staffed();
  run(office, 1000, 2);
  hub.ingest({ source: "cc", events: [{ type: "agent.hello", agent: "sub", name: "Sub", team: "T" }, { type: "agent.status", agent: "sub", state: "working", task: { id: "t", title: "Explore" } }] }, 1002);
  const desk = office.init().layout.items.find((it) => it.k === "reception")!;
  let p = find(office, "cc:sub")!;
  assert.ok(dest(p)[1] > desk.y + 0.5 && Math.abs(dest(p)[0] - (desk.x + 1.1)) < 1, "walks to the front of reception first");
  // Once there, they stop for two seconds, and the manager greets them.
  let t = 1002;
  while (find(office, "cc:sub")!.path && t < 1060) run(office, t, 0.25), (t += 0.25);
  const spoke = find(office, "office:manager")!.say;
  assert.ok(spoke && spoke.includes("Sub"), `manager greets them (${spoke})`);
  run(office, t, 1.5);
  assert.ok(!find(office, "cc:sub")!.path, "still checking in");
  run(office, t + 1.5, 1.5);
  p = find(office, "cc:sub")!;
  assert.deepEqual(dest(p), p.seat, "then off to their desk");
});

test("a courier brings a parcel; the manager signs for it and takes it to someone", () => {
  const { hub, office } = staffed();
  hub.ingest({ source: "cc", events: [{ type: "agent.hello", agent: "a", name: "Ada", team: "T" }] }, 1000);
  run(office, 1000, 60);
  office.visit("delivery");
  const courier = office.init().people.find((p) => p.kind === "visitor")!;
  assert.ok(courier.carry, "arrives carrying the parcel");
  assert.equal(office.init().feed[0].text, "A parcel arrived for Ada");
  let sawManagerCarry = false;
  for (let t = 1061; t < 1200; t += 0.5) {
    office.tick(t);
    if (find(office, "office:manager")?.carry) sawManagerCarry = true;
  }
  assert.ok(sawManagerCarry, "the manager carries it over");
  assert.ok(!office.init().people.some((p) => p.kind === "visitor"), "the courier has gone");
});

test("a guest chats with the manager, then leaves by the lift", () => {
  const { hub, office } = staffed();
  hub.ingest({ source: "cc", events: [{ type: "agent.hello", agent: "a", name: "Ada", team: "T" }] }, 1000);
  run(office, 1000, 60);
  office.visit("guest");
  let said = "";
  for (let t = 1061; t < 1200; t += 0.5) {
    office.tick(t);
    const g = office.init().people.find((p) => p.kind === "visitor");
    if (g?.say) said = g.say;
  }
  assert.match(said, /Ada/);
  assert.ok(!office.init().people.some((p) => p.kind === "visitor"));
});

test("cleaners work three areas, return to the lift and leave quietly", () => {
  const { hub, office } = staffed(undefined, { visitors: 0 });
  hub.ingest({ source: "cc", events: [{ type: "agent.hello", agent: "a", name: "Ada", team: "T" }] }, 1000);
  let t = 1060;
  run(office, 1000, 60);
  for (const kind of ["vacuum", "mop"] as const) {
    office.visit(kind);
    const worker = office.init().people.find(p => p.cleaning === kind)!;
    assert.equal(worker.kind, "visitor");
    const stops = new Set<string>();
    let returned = false;
    for (const end = t + 120; t < end; t += 0.25) {
      office.tick(t);
      const p = find(office, worker.id);
      if (!p) break;
      if (!p.path) stops.add([p.x, p.y].join(","));
      if (stops.size === 3 && near(dest(p), [worker.x, worker.y])) returned = true;
    }
    assert.equal(stops.size, 3);
    assert.ok(returned);
    assert.ok(!find(office, worker.id));
  }
  assert.ok(!office.init().feed.some(f => f.type === "visitor"));
});

test("scheduled cleaners alternate and stop when visitors are disabled", () => {
  const { hub, office, store } = staffed(undefined, { visitors: 2 });
  hub.ingest({ source: "cc", events: [{ type: "agent.hello", agent: "a", name: "Ada", team: "T" }] }, 1000);
  const seen = new Map<string, string>();
  for (let t = 1001; t <= 1500; t++) {
    office.tick(t);
    for (const p of office.init().people) if (p.cleaning) seen.set(p.id, p.cleaning);
  }
  assert.deepEqual([...seen.values()].slice(0, 2), ["vacuum", "mop"]);
  office.setOffice({ ...hub.settings(store.config, "UTC"), visitors: 0 });
  for (let t = 1501; t <= 1800; t++) {
    office.tick(t);
    assert.ok(office.init().people.every(p => !p.cleaning || seen.has(p.id)));
  }
});

function visitorOffice(timezone = "UTC", visitors = 0) {
  const { store } = setup();
  const office = new Office({ name: "Test", timezone, speed: 2, random: () => 0.02 });
  const hub = new Hub(store, office, quiet);
  office.setOffice({ ...hub.settings(store.config, timezone), visitors, pet: "none", seasonal: false });
  office.tick(1000);
  hub.ingest({ source: "cc", events: ["a", "b", "c"].map(agent => ({ type: "agent.hello", agent })) }, 1000);
  run(office, 1000, 40);
  return { office, hub };
}

test("special visitors rotate, respect local night hours and stop at zero", () => {
  function visits(zone: string, interval: number) {
    const { office } = visitorOffice(zone, interval);
    const seen = new Set<string>();
    for (let t = 1041; t < 2800; t++) {
      office.tick(t);
      const active = office.init().people.filter(p => p.visitor);
      assert.ok(active.length <= 1);
      if (active.length) seen.add(active[0].visitor!);
    }
    return [...seen].sort();
  }
  const daytime = ["candidate", "maintenance", "pest", "photographer", "pizza", "window"];
  assert.deepEqual(visits("Pacific/Auckland", 4), daytime);
  assert.deepEqual(visits("UTC", 4), [...daytime, "guard"].sort());
  assert.deepEqual(visits("UTC", 0), []);
});

test("the window cleaner stays outside and the patrol, repair and mouse chase finish", () => {
  const { office } = visitorOffice();
  let t = 1040;
  for (const kind of ["window", "guard", "maintenance", "pest"] as const) {
    office.visit(kind);
    const v = office.init().people.find(p => p.visitor === kind)!;
    assert.equal(v.kind, "visitor");
    const stops = new Set<string>();
    let repaired = false;
    let chased = false;
    for (const end = t + 120; t < end; t += 0.25) {
      office.tick(t);
      const p = find(office, v.id);
      if (!p) break;
      if (!p.path) stops.add([p.x, p.y].join(","));
      if (kind === "window") {
        assert.equal(p.path, null);
        assert.ok(office.init().layout.items.some(i => i.k === "window" && i.x === p.x && i.y === p.y));
      }
      if (p.icon === "gear") repaired = true;
      if ((p.pace ?? 1) > 1) chased = true;
    }
    if (kind === "guard") assert.ok(stops.size >= 3);
    if (kind === "maintenance") assert.ok(repaired);
    if (kind === "pest") assert.ok(chased);
    assert.ok(!find(office, v.id));
  }
});

test("a candidate waits at reception and interviews with the manager in a reserved room", () => {
  const { office, hub } = visitorOffice();
  office.visit("candidate");
  const guest = office.init().people.find(p => p.visitor === "candidate")!;
  const room = office.init().layout.rooms![0];
  let waited = false, seated = false;
  for (let t = 1040; t < 1160; t += 0.25) {
    office.tick(t);
    const p = find(office, guest.id);
    if (!p) break;
    if (p.icon === "dots") waited = true;
    if (!seated && p.pose === "sit" && find(office, "office:manager")!.pose === "sit") {
      assert.ok(waited);
      assert.ok(p.x > room.x && p.x < room.x + room.w && p.y > room.y && p.y < room.y + room.h);
      seated = true;
      hub.ingest({ source: "cc", events: ["a", "b"].map(agent => ({
        type: "agent.status", agent, state: "working", task: { id: "pair", title: "Pair" },
      })) }, t);
      assert.ok(!find(office, "cc:a")!.act.includes(room.name));
    }
  }
  assert.ok(seated);
  assert.ok(!find(office, guest.id));
  run(office, 1160, 20);
  assert.ok(find(office, "cc:a")!.act.includes(room.name));
  office.visit("candidate");
  assert.ok(!office.init().people.some(p => p.visitor === "candidate"), "no free room");
});

for (const kind of ["pizza", "photographer"] as const) {
  test(`${kind} gathers idle people only and work interrupts the group`, () => {
    const { office, hub } = visitorOffice();
    const work = (agent: string, t: number) => hub.ingest({ source: "cc", events: [
      { type: "agent.status", agent, state: "working", task: { id: agent, title: "Busy" } },
    ] }, t);
    work("c", 1040);
    office.visit(kind);
    let joined = false, action = false;
    for (let t = 1040; t < 1160; t += 0.25) {
      office.tick(t);
      const v = office.init().people.find(p => p.visitor === kind);
      if (v?.effect === (kind === "pizza" ? "serve" : "flash")) action = true;
      assert.equal(find(office, "cc:c")!.effect, undefined);
      if (!joined && find(office, "cc:a")!.effect && find(office, "cc:b")!.effect) {
        assert.equal(find(office, "cc:a")!.effect, kind === "pizza" ? "slice" : "pose");
        joined = true;
        work("a", t);
      }
      if (joined) assert.equal(find(office, "cc:a")!.effect, undefined);
    }
    assert.ok(joined && action);
    assert.equal(find(office, "cc:a")!.pose, "type");
    assert.ok(!office.init().people.some(p => p.visitor));
  });
}

test("visitors turn up about as often as office.visitors says", () => {
  const { hub, office } = staffed(undefined, { visitors: 10 });
  hub.ingest({ source: "cc", events: [{ type: "agent.hello", agent: "a", name: "Ada", team: "T" }] }, 1000);
  run(office, 1000, 3 * 3600, 2);
  const visits = office.init().feed.filter((f) => f.type === "visitor").length;
  assert.ok(visits >= 10 && visits <= 30, `${visits} visits in 3 hours`);
});

test("an agent who picks up work away from their desk shows “!” and hurries back", () => {
  const { hub, office } = staffed(undefined, { manager: null });
  hub.ingest({ source: "cc", events: [{ type: "agent.hello", agent: "a", name: "Ada", team: "T" }] }, 1000);
  run(office, 1000, 3);
  // Send them off to the coffee machine, as if wandering.
  const seat = find(office, "cc:a")!.seat!;
  const coffee = office.init().layout.items.find((it) => it.k === "coffee")!;
  (office as unknown as { queue(p: unknown, a: string, s: unknown[]): void }).queue(
    (office as unknown as { people: Map<string, unknown> }).people.get("cc:a"), "Getting coffee", [{ go: [coffee.x + 0.6, 1.25] }, { wait: 60 }]);
  run(office, 1003, 20);
  hub.ingest({ source: "cc", events: [{ type: "agent.status", agent: "a", state: "working", task: { id: "t", title: "Fix" } }] }, 1023);
  let p = find(office, "cc:a")!;
  assert.equal(p.icon, "alert", "“!” first");
  run(office, 1023, 1);
  p = find(office, "cc:a")!;
  assert.equal(p.pace, 2.2, "then rushes");
  assert.deepEqual(dest(p), seat);
  assert.equal(p.icon, "alert");
});

test("the final step onto the sofa starts beside its actual position", () => {
  const { hub, office } = staffed("agents:\n  cc:a: { name: Ada, likes: { desk: 0, coffee: 0, window: 0, chat: 0, read: 0, board: 0, cat: 0, nap: 9, cooler: 0 } }\n");
  hub.ingest({ source: "cc", events: [{ type: "agent.hello", agent: "a" }] }, 1000);
  let reached = false;
  hub.ingest({ source: "cc", events: Array.from({ length: 12 }, (_, i) => ({
    type: "agent.hello", agent: `neighbour-${i}`, team: `Team ${i % 6}`,
  })) }, 1000);
  for (let t = 1000; t < 1150 && !reached; t += 0.1) {
    office.tick(t);
    const p = find(office, "cc:a")!;
    const sofa = office.init().layout.items.find(it => it.k === "sofa");
    if (sofa && p.act === "Having a nap" && p.path) {
      const end = p.path.at(-1)!;
      if (Math.abs(end[0] - sofa.x - 0.85) < 0.001) {
        assert.ok(Math.hypot(p.path[0][0] - end[0], p.path[0][1] - end[1]) < 1);
        reached = true;
      }
    }
  }
  assert.ok(reached);
});

test("paths stay on the accessible floor for outdoor and disconnected destinations", () => {
  const areas = [0, 6].map(x => ({ x, y: 0, w: 2, h: 2 }));
  const route = makeRouter({ W: 8, D: 2, solid: [], areas });
  for (const target of [2.5, 7]) {
    assert.ok(route(1, 1, target, 1).every(([x,y]) => x >= 0 && x < 2 && y >= 0 && y < 2));
  }
});

test("idle agents chat by the water cooler", () => {
  const zero = "{ desk: 0, coffee: 0, window: 0, chat: 0, read: 0, board: 0, cat: 0, nap: 0, cooler: 9 }";
  const { hub, office } = staffed(`agents:\n  cc:a: { name: Ada, likes: ${zero} }\n  cc:b: { name: Bo, likes: ${zero} }\n`, { manager: null });
  hub.ingest({ source: "cc", events: [{ type: "agent.hello", agent: "a" }, { type: "agent.hello", agent: "b" }] }, 1000);
  let chatted = false;
  for (let t = 1000; t < 1200 && !chatted; t += 0.5) {
    office.tick(t);
    chatted = office.init().people.some((p) => /^Chatting by the water cooler with (Ada|Bo)$/.test(p.act));
  }
  assert.ok(chatted);
});

for (const activity of ["cooler", "chat"]) {
  test(`idle ${activity} conversations score once for both agents and persist`, () => {
    const likes = (choice: string) => "{ " + ["desk", "coffee", "window", "chat", "read", "board", "cat", "nap", "cooler"]
      .map(key => key + ": " + (key === choice ? 9 : 0)).join(", ") + " }";
    const { hub, office } = staffed(`agents:
  cc:a: { name: Ada, likes: ${likes(activity)} }
  cc:b: { name: Bo, likes: ${likes("desk")} }
`, { manager: null });
    hub.ingest({ source: "cc", events: [{ type: "agent.hello", agent: "a" }, { type: "agent.hello", agent: "b" }] }, 1000);
    const results: Array<{ participants: string[]; delta: number }> = [];
    office.on(patch => results.push(...(patch.conversations ?? [])));
    for (let t = 1000; t < 1200; t += 0.25) {
      office.tick(t);
      const score = find(office, "cc:a")?.relationships?.["cc:b"];
      if (score === undefined) continue;
      assert.equal(Math.abs(score), 1);
      assert.equal(find(office, "cc:b")?.relationships?.["cc:a"], score);
      run(office, t + 0.25, 3);
      assert.equal(office.save().records["cc:a"].relationships?.["cc:b"], score);
      assert.equal(results.length, 1);
      assert.deepEqual(results[0].participants.slice().sort(), ["cc:a", "cc:b"]);
      assert.equal(results[0].delta, score);
      return;
    }
    assert.fail("No conversation scored");
  });
}

test("pets are cats, dogs, both or none", () => {
  const kinds = (pet: OfficeSettings["pet"]) => {
    const { hub, office } = staffed(undefined, { pet });
    hub.ingest({ source: "cc", events: Array.from({ length: 30 }, (_, i) => ({ type: "agent.hello" as const, agent: `a${i}` })) }, 1000);
    return office.init().cats.map((c) => c.kind);
  };
  assert.deepEqual(kinds("cat"), ["cat", "cat"]);
  assert.deepEqual(kinds("dog"), ["dog", "dog"]);
  assert.deepEqual(kinds("both"), ["cat", "dog"]);
  assert.deepEqual(kinds("none"), []);
  // Older files said `cats: false`.
  assert.equal(normaliseConfig({ office: { cats: false } }).office.pet, "none");
});

test("seasonal decorations follow the calendar in the office's time zone", () => {
  assert.equal(seasonFor(new Date("2026-12-17T12:00:00Z"), "UTC"), "christmas");
  assert.equal(seasonFor(new Date("2026-10-31T12:00:00Z"), "UTC"), "halloween");
  assert.equal(seasonFor(new Date("2026-02-14T12:00:00Z"), "UTC"), "valentine");
  assert.equal(seasonFor(new Date("2026-07-01T12:00:00Z"), "UTC"), null);
  // Still 30 November in Los Angeles.
  assert.equal(seasonFor(new Date("2026-12-01T03:00:00Z"), "America/Los_Angeles"), null);
  const { office } = staffed(undefined, { seasonal: "christmas" });
  const { layout } = office.init();
  assert.equal(layout.season, "christmas");
  assert.ok(layout.items.some((it) => it.k === "xmastree"));
  const { office: plain } = staffed(undefined, { seasonal: false });
  assert.equal(plain.init().layout.season, undefined);
});

// ─── Personas ────────────────────────────────────────────────────────────────

test("personas come from the role, are written to office.yaml, and can be set by the connector", () => {
  const cases: Array<[string, string]> = [
    ["Backend engineer", "coder"], ["Copywriter", "writer"], ["Social", "writer"], ["Analyst", "analyst"], ["Data scientist", "analyst"],
    ["Tester", "tester"], ["QA engineer", "tester"], ["Designer", "designer"], ["Researcher", "researcher"], ["Explore helper", "researcher"],
    ["SRE", "ops"], ["Tech lead", "lead"], ["Product manager", "lead"], ["Claude Code · api", "coder"], ["Article writer", "writer"],
    ["Database engineer", "coder"], ["Receptionist", "generalist"], ["", "generalist"],
  ];
  for (const [role, persona] of cases) assert.equal(personaForRole(role), persona, role);

  const { path, store, hub, office } = setup();
  hub.ingest({ source: "cc", events: [
    { type: "agent.hello", agent: "w", name: "Wen", role: "Copywriter" },
    { type: "agent.hello", agent: "x", name: "Xan", role: "Backend engineer", persona: "tester" },
  ] }, 1000);
  store.writeNow();
  assert.match(readFileSync(path, "utf8"), /persona: writer/);
  assert.equal(store.config.agents["cc:x"].persona, "tester", "the connector's choice wins");
  assert.equal(office.init().people.find((p) => p.id === "cc:w")!.persona, "Writer");
});

test("a writer's chatter is about writing, and their emotes are a writer's", () => {
  const { hub, office } = setup();
  office.tick(1000);
  hub.ingest({ source: "cc", events: [{ type: "agent.hello", agent: "w", role: "Copywriter" }, { type: "agent.status", agent: "w", state: "working", task: { id: "t", title: "Blog post" } }] }, 1000);
  const writer = mergePersonas().get("writer")!;
  const coder = mergePersonas().get("coder")!;
  const said = new Set<string>();
  const icons = new Set<string>();
  for (let t = 1000; t < 1000 + 3 * 3600; t += 0.5) {
    office.tick(t);
    const p = office.init().people[0];
    if (p.say) said.add(p.say);
    if (p.icon) icons.add(p.icon);
  }
  assert.ok(said.size >= 3, `says a few things (${[...said].join(" | ")})`);
  for (const s of said) {
    assert.ok(!coder.work.includes(s), `a writer shouldn't say "${s}"`);
    assert.ok(writer.work.includes(s) || /^Level \d+!$/.test(s), `"${s}" is a writer's line`);
  }
  assert.deepEqual([...icons].filter((i) => i !== "star" && i !== "tick" && i !== "alert").sort(), [...writer.emotes].sort());
});

test("office.yaml can add personas and change the built-ins", () => {
  const yaml = `personas:
  sales:
    label: Sales
    match: "sales|account exec"
    work: ["Following up."]
    emotes: [chart, nonsense]
  writer:
    work: ["Words, words, words."]
agents:
  cc:a: { name: Ada, role: Writer }
  cc:b: { name: Bo, role: Sales lead }
  cc:c: { name: Cy, persona: astronaut }
`;
  const warnings: string[] = [];
  const cfg = normaliseConfig(parseYaml(yaml), (w) => warnings.push(w));
  assert.ok(warnings.some((w) => w.includes("nonsense")));
  assert.ok(warnings.some((w) => w.includes("astronaut")));
  const personas = mergePersonas(cfg.personas);
  assert.equal(personaForRole("Sales lead", personas), "sales", "custom personas match first");
  assert.deepEqual(personas.get("sales")!.emotes, ["chart"]);
  assert.deepEqual(personas.get("writer")!.work, ["Words, words, words."]);
  assert.deepEqual(personas.get("writer")!.emotes, ["pen", "book", "idea"], "unchanged parts stay");

  const { hub, office } = setup(yaml);
  hub.ingest({ source: "cc", events: [{ type: "agent.hello", agent: "b" }] }, 1000);
  assert.equal(office.init().people[0].persona, "Sales");
});

// ─── Desks ───────────────────────────────────────────────────────────────────

test("agents keep their desks while their connector is off, and sit back down when it returns", () => {
  const { hub, office, store } = setup();
  const hello = (agent: string) => ({ type: "agent.hello" as const, agent, team: "T" });
  hub.ingest({ source: "dm", events: [hello("a"), hello("b"), hello("c")] }, 1000);
  const deskOf = (id: string) => office.init().layout.items.find((it) => it.k === "desk" && it.agent === id);
  const before = ["dm:a", "dm:b", "dm:c"].map(deskOf);
  assert.ok(before.every(Boolean));
  const a = find(office, "dm:a")!;
  assert.deepEqual(before[0]?.deskOwner, { name: a.name, role: a.role, source: "dm", level: a.level });

  // The connector shuts down (saying bye), and another just goes quiet.
  hub.ingest({ source: "dm", events: [{ type: "agent.bye", agent: "a" }, { type: "agent.bye", agent: "b" }] }, 1001);
  hub.sweep(1001 + 1000);
  run(office, 1001, 120);
  assert.equal(office.init().people.filter((p) => !p.kind).length, 0, "everyone has gone home");
  assert.deepEqual(["dm:a", "dm:b", "dm:c"].map(deskOf), before, "their desks are kept");

  // A newcomer doesn't take them, and the office survives a restart.
  hub.ingest({ source: "x", events: [{ type: "agent.hello", agent: "n", team: "T" }] }, 2200);
  assert.ok(!before.some((d) => d!.x === deskOf("x:n")!.x && d!.y === deskOf("x:n")!.y), "the newcomer gets a new desk");
  const again = new Office({ name: "O", timezone: "UTC", speed: 2, pet: "none", saved: office.save() });
  new Hub(store, again, quiet);
  assert.deepEqual(["dm:a", "dm:b", "dm:c"].map((id) => again.init().layout.items.find((it) => it.k === "desk" && it.agent === id)), before);

  // Back again: same desks.
  hub.ingest({ source: "dm", events: [hello("a"), hello("b"), hello("c")] }, 2300);
  assert.deepEqual(["dm:a", "dm:b", "dm:c"].map(deskOf), before);
  for (const id of ["dm:a", "dm:b", "dm:c"]) assert.deepEqual(find(office, id)!.seat, office.init().people.find((p) => p.id === id)!.seat);
});

test("a desk is freed when its agent is gone for good, or taken out of office.yaml", () => {
  const { hub, office, store } = setup();
  hub.ingest({ source: "dm", events: [{ type: "agent.hello", agent: "a" }, { type: "agent.hello", agent: "b" }, { type: "agent.hello", agent: "c" }] }, 1000);
  const desked = () => office.init().layout.items.filter((it) => it.k === "desk" && it.agent?.startsWith("dm:")).map((it) => it.agent).sort();
  hub.ingest({ source: "dm", events: [{ type: "agent.bye", agent: "a", gone: true }, { type: "agent.bye", agent: "b" }] }, 1001);
  assert.deepEqual(desked(), ["dm:b", "dm:c"], "gone for good: desk freed");
  const config = structuredClone(store.config);
  delete config.agents["dm:b"];
  hub.reconfigure(config, "UTC");
  assert.deepEqual(desked(), ["dm:c"], "deleted from office.yaml: desk freed");
});

test("temporary agents aren't written to office.yaml, and free their desk when they leave", () => {
  const { hub, office, store, path } = setup();
  hub.ingest({ source: "gh", events: [{ type: "agent.hello", agent: "runner-9", name: "Rio", team: "web", temporary: true }, { type: "agent.status", agent: "runner-9", state: "working", task: { id: "1", title: "CI" } }] }, 1000);
  assert.equal(find(office, "gh:runner-9")!.name, "Rio");
  assert.equal(find(office, "gh:runner-9")!.st, "working");
  store.writeNow();
  assert.ok(!readFileSync(path, "utf8").includes("runner-9"), "not in office.yaml");
  hub.ingest({ source: "gh", events: [{ type: "agent.bye", agent: "runner-9" }] }, 1001);
  assert.ok(!office.init().layout.items.some((it) => it.k === "desk" && it.agent === "gh:runner-9"), "desk freed");
});

test("a parcel for you: the manager signs for it, takes it through your door and hands it to you", () => {
  const { office } = staffed();
  office.visit("parcel");
  const S = (office as unknown as { layout: { study: { beside: Point; inside: Point; outside: Point } } }).layout.study;
  let t = 1000;
  let reached = false;
  let held = false;
  let passedDoor = false;
  for (; t < 1300; t += 0.25) {
    office.tick(t);
    const m = find(office, "office:manager")!;
    const me = find(office, "office:owner")!;
    if (near([m.x, m.y], S.inside, 0.4)) passedDoor = true;
    if (near([m.x, m.y], S.beside, 0.3) && !m.path) reached = true;
    if (me.carry) held = true;
    if (reached && held && !me.carry && m.y > S.outside[1] - 0.2) break;
  }
  assert.ok(passedDoor, "through the door");
  assert.ok(reached, "beside your chair");
  assert.ok(held, "you hold the parcel for a moment");
  assert.ok(!find(office, "office:owner")!.say, "you say nothing");
  assert.ok(t < 1300, "and the manager comes back out");
});

test("the WC has a full wall, a single entrance and reachable stalls and sinks", () => {
  for (const n of [1, 4, 5, 15, 40]) {
    const layout = buildLayout(teamOf(n), roomsFor(n), { reception: true, season: "christmas" });
    const wc = layout.areas.find(a => a.kind === "bathroom")!;
    const door = layout.items.find(i => i.k === "wcdoor")!;
    assert.equal(layout.stalls.length, Math.ceil(n / 4));
    assert.equal(layout.sinks.length, 2);
    assert.equal(door.y, wc.y + wc.h);
    assert.ok(door.x + 1.4 < layout.items.find(i => i.k === "reception")!.x);
    assert.ok(layout.items.some(i => i.k === "wall" && i.fullHeight && i.y === door.y && i.x === wc.x));
    const route = makeRouter(layout);
    for (const target of [...layout.stalls, ...layout.sinks]) {
      const path = route(...layout.lift, ...target);
      assert.deepEqual(path.at(-1), target);
      const crossing = path.findIndex(p => p[1] < door.y);
      assert.ok(crossing > 0);
      const [x, y] = path[crossing - 1];
      const [ex, ey] = path[crossing];
      const through = x + (ex - x) * (door.y - y) / (ey - y);
      assert.ok(through >= door.x && through <= door.x + 1.4, "walks through the WC doorway");
    }
  }
});

test("stall capacity survives a smaller roster and a restart", () => {
  const { hub, office } = setup();
  hub.ingest({ source: "cc", events: Array.from({ length: 9 }, (_, i) => ({ type: "agent.hello", agent: String(i) })) }, 1000);
  for (let i = 0; i < 8; i++) office.dismiss("cc:" + i, true);
  run(office, 1000, 90);
  const saved = JSON.parse(JSON.stringify(office.save()));
  const restored = new Office({ name: "Test", timezone: "UTC", speed: 2, saved });
  for (const o of [office, restored]) {
    assert.equal(o.init().layout.items.filter(i => i.k === "stall").length, 3);
  }
});

function bathroomOffice() {
  const { store } = setup();
  // Always choose a bathroom break when a stall is free.
  const office = new Office({ name: "Test", timezone: "UTC", speed: 2, pet: "none", random: () => 0.97 });
  const hub = new Hub(store, office, quiet);
  office.tick(1000);
  hub.ingest({ source: "cc", events: ["a", "b"].map(agent => ({ type: "agent.hello", agent })) }, 1000);
  for (let t = 1000; t < 1100; t += 0.25) {
    office.tick(t);
    const people = office.init().people;
    assert.ok(people.filter(p => p.act === "Bathroom break").length <= 1, "a reservation excludes other agents");
    const inside = people.find(p => p.occupiedStall === 0);
    if (inside) return { hub, office, id: inside.id, t };
  }
  assert.fail("no bathroom break");
}

test("an idle agent occupies a cubicle for ten seconds, washes, then returns to the desk", () => {
  const { office, id, t } = bathroomOffice();
  run(office, t, 9.75);
  assert.equal(find(office, id)!.occupiedStall, 0);
  office.tick(t + 10);
  assert.equal(find(office, id)!.occupiedStall, undefined);
  let washed = false;
  for (let now = t + 10.25; now < t + 70; now += 0.25) {
    office.tick(now);
    const p = find(office, id)!;
    if (p.washing) {
      washed = true;
      assert.ok(office.init().layout.items.some(i => i.k === "sink" && near([p.x, p.y], [i.x + 0.72, i.y + 1.3])));
    }
    if (p.pose === "sit" && near([p.x, p.y], p.seat!)) return assert.ok(washed);
  }
  assert.fail("did not return to desk");
});

test("new work interrupts a bathroom break and releases the stall", () => {
  const { office, hub, id, t } = bathroomOffice();
  hub.ingest({ source: "cc", events: [{ type: "agent.status", agent: id.slice(3), state: "working", task: { id: "t", title: "Fix" } }] }, t + 1);
  assert.equal(find(office, id)!.occupiedStall, undefined);
  let reused = false;
  for (let now = t + 1; now < t + 100; now += 0.25) {
    office.tick(now);
    const p = find(office, id)!;
    assert.equal(p.st, "working");
    assert.ok(!p.washing);
    if (office.init().people.some(o => o.id !== id && o.occupiedStall === 0)) reused = true;
  }
  assert.ok(reused);
  assert.equal(find(office, id)!.pose, "type");
});

test("the server room is built on behind the back wall by the lift, racks inside, with a door from the office, and you can walk in", () => {
  for (const n of [0, 14, 40]) {
    const layout = buildLayout(n ? teamOf(n) : [], roomsFor(n), { reception: true });
    const hall = layout.areas.find((a) => a.kind === "hall")!;
    const S = layout.servers;
    assert.ok(Math.abs(S.x + S.w - (hall.x + hall.w)) < 1e-6 && Math.abs(S.y + S.h - hall.y) < 1e-6, `${n}: behind the back wall at its right end`);
    const lift = layout.items.find((it) => it.k === "lift")!;
    assert.ok(S.x - (lift.x + 1.7) < 1.5, `${n}: next to the lift`);
    const racks = layout.items.filter((it) => it.k === "rack");
    assert.ok(racks.length === 10 && racks.every((r) => r.x >= S.x && r.x < S.x + S.w && r.y >= S.y && r.y < S.y + S.h), `${n}: the racks are all in it`);
    const door = layout.items.find((it) => it.k === "serverdoor")!;
    assert.ok(door && Math.abs(door.y - hall.y) < 1e-6 && door.x > S.x && door.x < S.x + S.w, `${n}: its door is in the wall between`);
    const route = makeRouter(layout);
    for (const spot of S.spots) {
      const path = route(...layout.lift, ...spot);
      const end = path.at(-1)!;
      assert.ok(Math.hypot(end[0] - spot[0], end[1] - spot[1]) < 0.5, `${n}: you can walk to the racks`);
    }
    // Nobody walks outdoors: a route from the lift to the far front corner stays on the floor.
    const inside = (x: number, y: number) => layout.areas.some((a) => x >= a.x - 0.3 && x <= a.x + a.w + 0.3 && y >= a.y - 0.3 && y <= a.y + a.h + 0.3);
    for (const [x, y] of route(...layout.lift, hall.x + 1, hall.y + hall.h - 1)) assert.ok(inside(x, y), `${n}: (${x}, ${y}) is indoors`);
  }
});

test("deleting a section keeps offline levels, definitions and progress for the next presence report", () => {
  const { hub, office, store } = setup();
  hub.ingest({ source: "dm", events: ["a", "b"].flatMap(agent => [
    { type: "agent.hello", agent, team: "Tools" },
    ...[1, 2].map(id => ({ type: "task.done", agent, task: { id: agent + id, title: "Build" } })),
  ]) }, 1000);
  hub.ingest({ source: "dm", events: [{ type: "agent.bye", agent: "a" }] }, 1001);
  run(office, 1001, 120);
  const before = office.init();
  assert.equal(before.layout.items.find(i => i.agent === "dm:a")?.deskOwner?.level, 2);
  const pod = before.layout.pods[0];
  assert.deepEqual(pod.members, ["dm:a", "dm:b"]);
  const definitions = structuredClone(store.config.agents);
  hub.deletePod(pod.key, pod.members);
  assert.deepEqual(office.init().layout.pods, []);
  assert.equal(office.has("dm:b"), false);
  assert.equal(hub.sourceViews()[0].agents, 0);
  assert.deepEqual(store.config.agents, definitions);
  const again = new Office({ name: "O", timezone: "UTC", speed: 2, pet: "none", saved: office.save() });
  const restarted = new Hub(store, again, quiet);
  assert.equal(again.init().layout.pods.length, 0);
  restarted.ingest({ source: "dm", present: ["a", "b"] }, 1200);
  assert.deepEqual(again.init().people.map(p => p.xp), [40, 40]);
  assert.equal(again.init().layout.pods[0].name, "Tools");
});

test("a stale deletion cannot remove another section of a split team", () => {
  const { hub, office } = setup();
  hub.ingest({ source: "dm", events: Array.from({ length: 13 }, (_, i) =>
    ({ type: "agent.hello", agent: String(i), team: "Tools" })) }, 1000);
  const [first, second] = office.init().layout.pods;
  hub.deletePod(first.key, second.members);
  assert.equal(office.init().layout.pods.length, 2);
  hub.deletePod(first.key, first.members);
  hub.deletePod(first.key, first.members);
  assert.deepEqual(office.init().layout.pods.map(p => p.members), [second.members]);
  assert.deepEqual(office.ids(), second.members);
});

test("clearing Operations during a repair brings the engineer back to finish it", () => {
  const { hub, office } = setup("uptimeKumaToken: test");
  office.tick(1000);
  office.heartbeat("1", "Site", false, 1000);
  office.heartbeat("1", "Site", true, 1001);
  const pod = office.init().layout.pods[0];
  hub.deletePod(pod.key, pod.members);
  assert.ok(office.has("@ops"));
  run(office, 1001, 90);
  assert.equal(office.monitors[0].state, "up");
});

test("profile edits preserve the agent, progress, custom YAML and the exact preview across restarts", () => {
  const { hub, office, store, path } = setup(`agents:
  dm:a:
    name: Ada
    team: Platform # same desk
    role: Builder
    traits: [Quiet]
    look: { shirt: "#123456" }
`);
  hub.ingest({ source: "dm", events: [{ type: "task.done", agent: "a", task: { id: "1", title: "Build" } }] }, 1000);
  const before = office.init().people[0];
  const edit = { t: "editAgent", id: "dm:a", name: "  Jo  ", gender: "female" } as const;
  assert.equal(hub.editAgent(edit), undefined);
  assert.deepEqual(office.init().people[0].look, before.look);
  const look = randomAppearance(seededRandom("reroll"), "female");
  assert.equal(hub.editAgent({ ...edit, look }), undefined);
  const after = office.init().people[0];
  assert.equal(after.name, "Jo");
  assert.equal(after.gender, "female");
  assert.equal(after.xp, XP.task);
  assert.deepEqual(after.seat, before.seat);
  assert.deepEqual(after.traits, before.traits);
  assert.deepEqual(after.look, previewLook(look));
  assert.equal(office.init().layout.items.find(i => i.agent === "dm:a")?.deskOwner?.name, "Jo");
  assert.match(readFileSync(path, "utf8"), /# same desk/);
  const reloaded = new ConfigStore(path).load().agents["dm:a"];
  assert.deepEqual(reloaded, store.config.agents["dm:a"]);
  assert.equal(reloaded.gender, "female");
  assert.equal(reloaded.name, "Jo");
  assert.deepEqual(resolveLook("dm:a", reloaded.look), after.look);
});

test("invalid edits and external file changes cannot overwrite profiles", () => {
  const { hub, store, path } = setup();
  hub.ingest({ source: "dm", events: [{ type: "agent.hello", agent: "a", name: "Ada" }] }, 1000);
  store.writeNow();
  const edit = { t: "editAgent", id: "dm:a", name: "Jo" } as const;
  assert.ok(hub.editAgent({ ...edit, name: "  " }));
  assert.ok(hub.editAgent({ ...edit, gender: "invalid" as never }));
  assert.ok(hub.editAgent({ ...edit, look: { ...randomAppearance(Math.random), shirt: "constructor" } }));
  assert.ok(hub.editAgent({ ...edit, id: "office:owner" }));
  const external = readFileSync(path, "utf8") + "# new comment\n";
  writeFileSync(path, external);
  assert.ok(hub.editAgent(edit));
  assert.equal(readFileSync(path, "utf8"), external);
  assert.equal(store.config.agents[edit.id].name, "Ada");
});

test("temporary agent edits survive another hello without registering the agent", () => {
  const { hub, office, store } = setup();
  const hello = { source: "dm", events: [{ type: "agent.hello", agent: "tmp", temporary: true }] };
  hub.ingest(hello, 1000);
  assert.equal(hub.editAgent({ t: "editAgent", id: "dm:tmp", name: "Leo", gender: "male" }), undefined);
  hub.ingest(hello, 1001);
  assert.equal(office.init().people[0].name, "Leo");
  assert.equal(office.init().people[0].temporary, true);
  assert.equal(store.config.agents["dm:tmp"], undefined);
});

test("Paperclip names stay locked across presence reports while appearance and gender remain editable", () => {
  const { hub, office, store, path } = setup("agents:\n  paperclip:a:\n    name: Ada\n  custom:b:\n    name: Bea\n");
  hub.ingest({ source: "paperclip", present: ["a"] }, 1000);
  hub.ingest({ source: "custom", events: [{ type: "agent.hello", agent: "b", name: "Bea", nameLocked: true }] }, 1001);
  for (const p of office.init().people) {
    assert.equal(p.nameLocked, true);
    const edit = { t: "editAgent", id: p.id, name: "Changed" } as const;
    assert.match(hub.editAgent(edit)!, /Paperclip/);
    assert.equal(store.config.agents[p.id].name, p.name);
    const look = randomAppearance(seededRandom(p.id), "female");
    assert.equal(hub.editAgent({ ...edit, name: p.name, gender: "female", look }), undefined);
    const updated = office.init().people.find(q => q.id === p.id)!;
    assert.equal(updated.gender, "female");
    assert.deepEqual(updated.look, previewLook(look));
  }
  const reloaded = new ConfigStore(path);
  reloaded.load();
  const again = new Office({ name: "Office", timezone: "UTC", speed: 2, pet: "none" });
  new Hub(reloaded, again, quiet).ingest({ source: "custom", present: ["b"] }, 1002);
  assert.equal(again.init().people[0].nameLocked, true);
});

test("only supplied Paperclip names are locked", () => {
  const { hub, office } = setup();
  hub.ingest({ source: "paperclip", events: [
    { type: "agent.hello", agent: "a", name: "Ada" },
    { type: "agent.hello", agent: "a" },
    { type: "agent.hello", agent: "b", name: " " },
  ] }, 1000);
  assert.equal(find(office, "paperclip:a")?.nameLocked, true);
  assert.equal(find(office, "paperclip:b")?.nameLocked, false);
  for (const name of ["Jo", "Jean"]) {
    assert.equal(hub.editAgent({ t: "editAgent", id: "paperclip:b", name }), undefined);
  }
});

test("board counts coalesce within a patch, survive restart and expire", () => {
  const { hub, office } = staffed();
  const updates: unknown[] = [];
  office.on(patch => { if (patch.work) updates.push(patch.work); });
  const done = (id: string) => ({ type: "task.done", agent: "a", task: { id, title: id } });
  hub.ingest({ source: "cc", events: [done("one"), done("two")] }, 1001);
  office.tick(1002);
  const agent = find(office, "cc:a")!;
  assert.deepEqual(updates, [[{ hour: 0, id: agent.id, name: agent.name, colour: agent.look.shirt, count: 2 }]]);
  const restored = new Office({ name: "Test", timezone: "UTC", speed: 2, pet: "none", saved: office.save() });
  assert.deepEqual(restored.init().work, updates[0]);
  restored.now = 16 * 86400;
  restored.taskDone(agent.id, { id: "three", title: "three" });
  assert.deepEqual(restored.init().work?.map(r => r.hour), [restored.now]);
});

test("desk overrides persist independently of persona and can return to automatic", () => {
  const { office, hub, path } = setup();
  hub.ingest({source:"demo", events:[{type:"agent.hello", agent:"a", persona:"writer"}]}, 1000);
  const p = office.init().people[0];
  assert.equal(p.defaultDesk, "writer");
  const edit = {t:"editAgent", id:p.id, name:p.name} as const;
  assert.ok(hub.editAgent({...edit, deskStyle:"constructor" as never}));
  assert.equal(hub.editAgent({...edit, deskStyle:"ops"}), undefined);
  assert.equal(new ConfigStore(path).load().agents[p.id].deskStyle, "ops");
  assert.equal(office.init().people[0].persona, p.persona);
  assert.equal(hub.editAgent({...edit, deskStyle:"auto"}), undefined);
  assert.equal(office.init().people[0].deskStyle, "auto");
});

test("kitchen seating rounds up, leaves the windows and only routes through the kitchen door", () => {
  for (const n of [0,1,4,5,9,21,49,100]) {
    const layout = buildLayout(teamOf(n), roomsFor(n));
    const hall = layout.areas.find(a => a.kind === "hall")!;
    const k = layout.areas.find(a => a.kind === "kitchen")!;
    const door = layout.items.find(i => i.k === "kitchendoor")!;
    assert.equal(k.y, hall.y + hall.h);
    assert.equal(door.y, k.y);
    assert.ok(layout.items.some(i => i.k === "window"));
    assert.ok(layout.rooms.every(r => !overlaps(k,r)));
    assert.equal(layout.items.filter(i => i.k === "dining").length, Math.ceil(n/4));
    assert.equal(layout.seats.length, Math.ceil(n/4)*4);
    assert.equal(layout.items.filter(i => i.k === "mchair" && i.y > k.y && i.x < k.x+k.w).length, layout.seats.length);
    const route = makeRouter(layout);
    for (const goal of [...layout.seats.map(s => s.at), ...layout.food]) {
      const path = route(...layout.lift, ...goal);
      assert.deepEqual(path.at(-1),goal);
      const crossing = path.findIndex(([,y]) => y >= k.y);
      assert.ok(crossing > 0);
      const [x,y] = path[crossing-1], [x2,y2] = path[crossing];
      const at = x + (x2-x)*(k.y-y)/(y2-y);
      assert.ok(at >= door.x && at <= door.x+1.4, `${n} agents crossed at ${at}, door at ${door.x}`);
    }
  }
});

test("office XP migrates, aggregates across agents and preserves unlocks and design on restart", () => {
  const {office, hub} = setup();
  for (let i=0; i<25; i++) hub.ingest({source:"demo",events:[
    { type:"task.done", agent:String(i%2), task:{id:String(i), title:"Build"} },
  ]}, 1000+i);
  assert.equal(office.init().environment!.xp,500);
  assert.equal(office.init().feed.filter(f => f.text.includes("Office unlocked")).length,1);
  const design = {...office.init().environment!.design, weather:"Snow", floor:"Birch", hidden:[0]} as const;
  office.editOffice({...design,hidden:[0]});
  office.editOffice({...design,hidden:[-1]});
  const legacy = office.save();
  delete legacy.officeXP;
  const restored = new Office({name:"Test", timezone:"UTC", speed:2, saved:legacy});
  assert.deepEqual(restored.init().environment,office.init().environment);
  const saved = restored.save();
  saved.records = {};
  assert.equal(new Office({name:"Test",timezone:"UTC",speed:2,saved}).init().environment!.xp,500);
});

test("agents eat three local meals, reserve distinct seats, snack and rush back for work", () => {
  const {office,hub} = setup();
  office.timezone = "Asia/Tokyo";
  const start = Date.parse("2026-06-01T08:00:00+09:00")/1000;
  office.tick(start);
  hub.ingest({source:"demo",events:["a","b","c","d","e"].map(agent => ({type:"agent.hello",agent}))},start);
  for (const [hour, name] of [[0,"Breakfast"],[4,"Lunch"],[10,"Dinner"]] as const) {
    const ate = new Set<string>();
    for (let t=start+hour*3600;t<start+hour*3600+300;t++) {
      office.tick(t);
      const diners = office.init().people.filter(p => p.eating);
      assert.equal(new Set(diners.map(p => [p.x,p.y].join())).size, diners.length);
      for (const p of diners) if (p.act === name) {
        assert.equal(p.pose,"sit");
        ate.add(p.id);
      }
    }
    assert.equal(ate.size,5,name);
  }
  for (let t=start+36300;t<start+37500;t++) {
    office.tick(t);
    const diner = office.init().people.find(p => p.eating && p.act === "Snack break");
    if (!diner) continue;
    office.status(diner.id,{state:"working"});
    assert.ok(!find(office,diner.id)!.eating);
    run(office,t,60);
    assert.equal(find(office,diner.id)!.pose,"type");
    return;
  }
  assert.fail("no snack break");
});
