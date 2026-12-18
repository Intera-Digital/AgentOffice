import { once } from "node:events";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import WebSocket from "ws";
import { PROTOCOL_VERSION } from "@agent-office/protocol";
import { endpoints } from "../../client/src/server-url.ts";
import { ConfigStore } from "../src/config/store.ts";
import { Hub } from "../src/hub.ts";
import { createHttpServer, Guard, type HttpServer } from "../src/net/http.ts";
import { Office } from "../src/sim/office.ts";

const quiet = { info() {}, warn() {}, error() {} };
let http: HttpServer;
let base: string;

before(async () => {
  const dir = mkdtempSync(join(tmpdir(), "agent-office-net-"));
  writeFileSync(join(dir, "office.yaml"), "uptimeKumaToken: kuma\nclients:\n  password: open sesame\nconnectors:\n  tokens: [send]\n");
  const store = new ConfigStore(join(dir, "office.yaml"));
  store.load();
  const office = new Office({ name: "Net", timezone: "UTC", speed: 2, pet: "none" });
  http = createHttpServer({ hub: new Hub(store, office, quiet), office, log: quiet, now: () => Date.now() / 1000 });
  office.on(http.broadcast);
  await new Promise<void>((ok) => http.server.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${(http.server.address() as AddressInfo).port}`;
});
after(() => http.server.close());

const post = (body: unknown, token?: string) =>
  fetch(`${base}/api/v1/events`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });

const wsOutcome = (token?: string) =>
  new Promise<string>((ok) => {
    const ws = new WebSocket(`${base.replace("http", "ws")}/ws`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
    ws.on("message", (d) => {
      ok(JSON.parse(String(d)).t);
      ws.close();
    });
    ws.on("unexpected-response", (_req, res) => {
      ok(String(res.statusCode));
      ws.terminate();
    });
    ws.on("error", () => {});
  });

test("info is public and reports the protocol", async () => {
  const info = await (await fetch(`${base}/api/v1/info`)).json();
  assert.equal(info.protocol, PROTOCOL_VERSION);
  assert.equal(info.app, "agent-office-server");
  assert.equal(info.passwordRequired, true);
});

test("Kuma receiver authenticates and accepts test and monitor notifications", async () => {
  const send = (token: string, body: unknown) => fetch(base + "/api/v1/uptime-kuma", {
    method: "POST", headers: { authorization: "Bearer " + token }, body: JSON.stringify(body),
  });
  const probe = { monitor: null, heartbeat: null, msg: "test" };
  assert.equal((await send("send", probe)).status, 401);
  assert.equal((await send("kuma", probe)).status, 200);
  assert.equal((await send("kuma", {})).status, 400);
  assert.equal((await send("kuma", { monitor: { id: 7, name: "Website" }, heartbeat: { status: 0, time: "2026-12-17 09:00:00" } })).status, 200);
});

test("connectors need the connector token", async () => {
  assert.equal((await post({ source: "s", events: [] })).status, 401);
  assert.equal((await post({ source: "s", events: [] }, "open sesame")).status, 401);
  assert.equal((await post({ source: "s", events: [] }, "send")).status, 200);
});

const login = (password: string) =>
  fetch(`${base}/api/v1/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password }) });

test("clients need the password from office.yaml", async () => {
  assert.equal(await wsOutcome(), "401");
  assert.equal(await wsOutcome("open sesame"), "init");
  assert.equal((await fetch(`${base}/api/v1/agents`)).status, 401);
  assert.equal((await login("open sesame")).status, 200);
  const wrong = await login("guess");
  assert.equal(wrong.status, 401);
  assert.equal((await wrong.json()).error, "Wrong password");
});

test("wrong passwords lock an address out for a while", () => {
  const req = { socket: { remoteAddress: "10.0.0.9" } } as never;
  const guard = new Guard(() => "pw", { info() {}, warn() {}, error() {} });
  for (let i = 0; i < Guard.MAX_TRIES; i++) assert.equal(guard.check(req, "nope", 1000), "wrong");
  assert.equal(guard.check(req, "pw", 2000), "locked", "even the right password waits out the lock");
  assert.equal(guard.check({ socket: { remoteAddress: "10.0.0.10" } } as never, "pw", 2000), "ok", "other addresses are unaffected");
  assert.equal(guard.check(req, "pw", 2000 + Guard.WINDOW), "ok");
  assert.equal(guard.check(req, "", 2000 + Guard.WINDOW), "missing");
});

test("connectors on another protocol version are refused clearly", async () => {
  const res = await post({ protocol: PROTOCOL_VERSION + 1, source: "s", events: [] }, "send");
  assert.equal(res.status, 400);
  assert.match((await res.json()).errors[0], /protocol/);
});

test("the client understands the usual ways of writing a server address", () => {
  const e = endpoints("office.lan");
  assert.equal(e.base, "http://office.lan:4300");
  assert.equal(e.ws, "ws://office.lan:4300/ws");
  assert.equal(e.login, "http://office.lan:4300/api/v1/login");
  assert.equal(endpoints("10.0.0.5:4310").ws, "ws://10.0.0.5:4310/ws");
  assert.equal(endpoints("https://office.example.com").ws, "wss://office.example.com/ws");
  assert.equal(endpoints("https://example.com/office/").info, "https://example.com/office/api/v1/info");
});

test("Portal uses viewer auth and exposes agent appearance and task without office geometry", async () => {
  const url = base + "/api/v1/portal";
  assert.equal((await fetch(url)).status, 401);
  const event = { type: "agent.status", agent: "ada", state: "working", task: { id: "1", title: "Run tests" } };
  assert.equal((await post({ source: "portal", events: [event] }, "send")).status, 200);
  const res = await fetch(url, { headers: { authorization: "Bearer open sesame" } });
  assert.equal(res.status, 200);
  const roster = await res.json();
  const ada = roster.agents.find((p: { task: string }) => p.task === "Run tests");
  assert.equal(ada.state, "working");
  assert.ok(ada.level >= 1);
  assert.match(ada.look.shirt, /^#[0-9a-f]{6}$/i);
  assert.equal(ada.x, undefined);
  assert.equal(roster.layout, undefined);
});

test("a signed-in client can clear a section and other viewers receive the new layout", { timeout: 5000 }, async () => {
  await post({ source: "net", events: [{ type: "agent.hello", agent: "a", team: "Network" }] }, "send");
  const connect = () => new WebSocket(base.replace("http", "ws") + "/ws", { headers: { authorization: "Bearer open sesame" } });
  const editor = connect();
  const viewer = connect();
  try {
    const [[data]] = await Promise.all([once(editor, "message"), once(viewer, "message")]);
    const init = JSON.parse(String(data));
    const pod = init.layout.pods.find((p: { name: string }) => p.name === "Network");
    assert.deepEqual(pod.members, ["net:a"]);
    const update = once(viewer, "message");
    editor.send(JSON.stringify({ t: "deletePod", key: pod.key, members: pod.members }));
    const [message] = await update;
    const patch = JSON.parse(String(message));
    assert.deepEqual(patch.gone, ["net:a"]);
    assert.ok(!patch.layout.pods.some((p: { key: string }) => p.key === pod.key));
  } finally {
    editor.close();
    viewer.close();
  }
});

test("profile edits broadcast the new profile and acknowledge the save", { timeout: 5000 }, async () => {
  await post({ source: "edit", events: [{ type: "agent.hello", agent: "a", name: "Original" }] }, "send");
  const ws = new WebSocket(base.replace("http", "ws") + "/ws", { headers: { authorization: "Bearer open sesame" } });
  try {
    await once(ws, "message");
    const messages: unknown[] = [];
    const result = new Promise<void>(resolve => ws.on("message", data => {
      const message = JSON.parse(String(data));
      messages.push(message);
      if (message.t === "agentEditResult") resolve();
    }));
    ws.send(JSON.stringify({ t: "editAgent", id: "edit:a", name: "Isla", gender: "female" }));
    await result;
    assert.partialDeepStrictEqual(messages, [
      { t: "patch", people: [{ id: "edit:a", name: "Isla", gender: "female" }] },
      { t: "agentEditResult", id: "edit:a" },
    ]);
  } finally {
    ws.close();
  }
});
