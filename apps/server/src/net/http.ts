/**
 * The server's network surface. It hosts no UI: clients are separate apps
 * that connect to the WebSocket.
 *
 *   GET  /api/v1/info     name, version and protocol (public)
 *   GET  /api/v1/health   liveness (public)
 *   POST /api/v1/login    check the client password (LoginRequest)
 *   POST /api/v1/events   connector batches (EventBatch)      connector token
 *   GET  /api/v1/agents   who is in the office right now       client password
 *   GET  /ws              WebSocket: InitMessage, then patches  client password
 *
 * Both are sent as "Authorization: Bearer <secret>". With no password or
 * connector tokens in office.yaml, that side is open. Wrong passwords are
 * limited per address (see Guard) so they can't be guessed quickly.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer as createHttp, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createServer as createHttps } from "node:https";
import { WebSocketServer, type WebSocket } from "ws";
import { APP_VERSION, CLOSE_CODES, PROTOCOL_VERSION, type ServerInfo, type ServerMessage } from "@agent-office/protocol";
import type { Hub } from "../hub.ts";
import type { Office } from "../sim/office.ts";
import type { Logger } from "../util/log.ts";

const MAX_BODY = 1 << 20;

export interface HttpOptions {
  hub: Hub;
  office: Office;
  log: Logger;
  now: () => number;
  /** PEM files; when both are given the server speaks HTTPS/WSS. */
  tls?: { cert: string; key: string };
}

export interface HttpServer {
  server: Server;
  secure: boolean;
  broadcast: (m: ServerMessage) => void;
  clients: () => number;
  /** Disconnect every client, e.g. after the password changes; they must log in again. */
  disconnectAll: (reason: string) => void;
}

export function createHttpServer({ hub, office, log, now, tls }: HttpOptions): HttpServer {
  const handler = async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const url = new URL(req.url ?? "/", "http://office");
      switch (url.pathname) {
        case "/api/v1/uptime-kuma": {
          const token = hub.config.uptimeKumaToken;
          if (!token) return json(res, 404, { error: "Receiver disabled" });
          if (req.method !== "POST") return json(res, 405, { error: "POST only" });
          if (!allowed(req, [token])) return json(res, 401, { error: "Invalid webhook token" });
          let data;
          try { data = JSON.parse(await readBody(req)); }
          catch { return json(res, 400, { error: "Expected JSON under 1 MB" }); }
          if (data?.monitor === null && data?.heartbeat === null) return json(res, 200, { ok: true });
          const id = data?.monitor?.id ?? data?.monitorId;
          const status = data?.heartbeat?.status ?? data?.status;
          if (!["string", "number"].includes(typeof id) || !String(id).trim() || String(id).length > 100)
            return json(res, 400, { error: "Missing or invalid monitor ID" });
          if ([2, 3].includes(status)) return json(res, 200, { ok: true });
          if (![0, 1, "up", "down"].includes(status)) return json(res, 400, { error: "Invalid heartbeat status" });
          const time = data.heartbeat?.time ?? data.time;
          const utc = typeof time === "string" && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(?:\.\d+)?$/.test(time);
          const at = time == null ? now() : Date.parse(utc ? time.replace(" ", "T") + "Z" : time) / 1000;
          if (!Number.isFinite(at)) return json(res, 400, { error: "Invalid heartbeat time" });
          const name = String(data.monitor?.name ?? data.name ?? id).slice(0, 100);
          if (!office.has("@ops")) hub.staffOps();
          const ok = office.heartbeat(String(id), name, status === 1 || status === "up", at);
          return json(res, ok ? 200 : 409, ok ? { ok } : { error: "All server racks occupied" });
        }
        case "/api/v1/events":
          return await events(req, res);
        case "/api/v1/info": {
          const info: ServerInfo = {
            app: "agent-office-server", version: APP_VERSION, protocol: PROTOCOL_VERSION, name: office.name,
            passwordRequired: !!hub.config.clients.password,
          };
          return json(res, 200, info);
        }
        case "/api/v1/login": {
          if (req.method !== "POST") return json(res, 405, { ok: false, error: "POST only" });
          let password = "";
          try {
            password = String((JSON.parse(await readBody(req)) as { password?: unknown }).password ?? "");
          } catch {
            return json(res, 400, { ok: false, error: "Body is not valid JSON" });
          }
          const verdict = guard.check(req, password);
          return json(res, verdict === "ok" ? 200 : verdict === "locked" ? 429 : 401, { ok: verdict === "ok", error: REFUSAL[verdict] });
        }
        case "/api/v1/health":
          return json(res, 200, { ok: true, agents: office.ids().length, clients: wss.clients.size });
        case "/api/v1/portal":
        case "/api/v1/agents": {
          const verdict = guard.check(req, bearer(req));
          if (verdict !== "ok") return json(res, verdict === "locked" ? 429 : 401, { ok: false, error: REFUSAL[verdict] });
          const init = office.init(hub.sourceViews());
          if (url.pathname === "/api/v1/portal") {
            const agents = init.people.filter(p => !p.kind && p.st !== "leaving");
            res.setHeader("Cache-Control", "no-store");
            return json(res, 200, {
              total: agents.length,
              agents: agents.slice(0, 128).map(p => ({
                id: p.id, name: p.name, state: p.st, look: p.look, level: p.level, done: p.ok,
                task: (p.ask?.title || p.task?.title || p.act).slice(0, 100),
              })),
            });
          }
          return json(res, 200, {
            agents: init.people.map(({ id, name, source, team, role, st, act, level }) => ({ id, name, source, team, role, status: st, activity: act, level })),
            sources: init.sources,
          });
        }
        default:
          return json(res, 404, { ok: false, error: "Not found. This is an Agent Office server; open it with the Agent Office client." });
      }
    } catch (err) {
      log.error(`HTTP ${req.method} ${req.url}: ${(err as Error).message}`);
      if (!res.headersSent) json(res, 500, { ok: false, error: "Internal error" });
    }
  };

  const server: Server = tls
    ? (createHttps({ cert: readFileSync(tls.cert), key: readFileSync(tls.key) }, handler) as unknown as Server)
    : createHttp(handler);

  async function events(req: IncomingMessage, res: ServerResponse) {
    if (req.method !== "POST") return json(res, 405, { ok: false, error: "POST only" });
    if (!allowed(req, hub.config.connectors.tokens)) return json(res, 401, { ok: false, accepted: 0, errors: ["Missing or wrong connector token"] });
    let body: unknown;
    try {
      body = JSON.parse(await readBody(req));
    } catch (err) {
      return json(res, 400, { ok: false, accepted: 0, errors: [(err as Error).message === "too big" ? "Body over 1 MB" : "Body is not valid JSON"] });
    }
    const result = hub.ingest(body, now());
    json(res, result.accepted || result.ok ? 200 : 400, result);
  }

  // Clients.
  const guard = new Guard(() => hub.config.clients.password, log);
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  server.on("upgrade", (req, socket, head) => {
    // A third-party page must not be able to send commands through a logged-in socket.
    const origin = req.headers.origin;
    if (origin && origin !== `http://${req.headers.host}` && origin !== `https://${req.headers.host}`) return socket.destroy();
    if (new URL(req.url ?? "/", "http://office").pathname !== "/ws") return socket.destroy();
    const verdict = guard.check(req, bearer(req));
    if (verdict !== "ok") {
      socket.end(verdict === "locked" ? "HTTP/1.1 429 Too Many Requests\r\nContent-Length: 0\r\n\r\n" : "HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\n\r\n");
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
  });

  // Drop clients that stop answering pings.
  const alive = new WeakSet<WebSocket>();
  wss.on("connection", (ws: WebSocket, req: IncomingMessage) => {
    alive.add(ws);
    ws.on("message", (data, binary) => {
      if (binary || ws.readyState !== ws.OPEN) return;
      let msg;
      try { msg = JSON.parse(String(data)); } catch { return; }
      if (msg?.t === "editOffice") office.editOffice(msg.design);
      else if (msg?.t === "deletePod" && typeof msg.key === "string" && Array.isArray(msg.members)) {
        hub.deletePod(msg.key, msg.members);
      } else if (msg?.t === "editAgent" && typeof msg.id === "string") {
        const error = hub.editAgent(msg);
        ws.send(JSON.stringify({ t: "agentEditResult", id: msg.id, error }));
      }
    });
    ws.on("pong", () => alive.add(ws));
    ws.on("error", () => ws.terminate());
    const who = req.headers["user-agent"]?.match(/agent-office-client\/\S+/)?.[0] ?? "a client";
    log.info(`Connected ${who} from ${req.socket.remoteAddress} (${wss.clients.size} watching)`);
    ws.on("close", () => log.info(`A client left (${wss.clients.size} watching)`));
    ws.send(JSON.stringify(office.init(hub.sourceViews())));
  });
  const ping = setInterval(() => {
    for (const ws of wss.clients) {
      if (!alive.has(ws)) ws.terminate();
      else {
        alive.delete(ws);
        ws.ping();
      }
    }
  }, 30_000);
  server.on("close", () => clearInterval(ping));

  const broadcast = (m: ServerMessage) => {
    if (!wss.clients.size) return;
    const data = JSON.stringify(m);
    for (const ws of wss.clients) if (ws.readyState === ws.OPEN) ws.send(data);
  };
  const disconnectAll = (reason: string) => {
    for (const ws of wss.clients) ws.close(CLOSE_CODES.loggedOut, reason);
  };
  return { server, secure: !!tls, broadcast, clients: () => wss.clients.size, disconnectAll };
}

const bearer = (req: IncomingMessage) => (req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
const digest = (s: string) => createHash("sha256").update(s).digest();
const same = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

/** Constant-time bearer token check. No tokens configured = open. */
function allowed(req: IncomingMessage, tokens: string[]): boolean {
  if (!tokens.length) return true;
  const given = bearer(req);
  return tokens.some((t) => same(t, given));
}

type Verdict = "ok" | "missing" | "wrong" | "locked";
const REFUSAL: Record<Verdict, string | undefined> = {
  ok: undefined,
  missing: "This office needs a password",
  wrong: "Wrong password",
  locked: "Too many wrong passwords; try again in a minute",
};

/**
 * Checks the client password. After MAX_TRIES wrong ones from an address
 * within WINDOW, that address is refused for WINDOW, right password or not.
 */
export class Guard {
  static readonly MAX_TRIES = 5;
  static readonly WINDOW = 60_000;
  readonly password: () => string | undefined;
  readonly log: Logger;
  readonly failures = new Map<string, { count: number; first: number; until: number }>();

  constructor(password: () => string | undefined, log: Logger) {
    this.password = password;
    this.log = log;
  }

  check(req: IncomingMessage, given: string, now = Date.now()): Verdict {
    const want = this.password();
    if (!want) return "ok";
    const who = req.socket.remoteAddress ?? "?";
    const f = this.failures.get(who);
    if (f && f.until > now) return "locked";
    if (given && same(want, given)) {
      this.failures.delete(who);
      return "ok";
    }
    if (!given) return "missing";
    const fresh = !f || now - f.first > Guard.WINDOW;
    const next = fresh ? { count: 1, first: now, until: 0 } : { ...f, count: f.count + 1 };
    if (next.count >= Guard.MAX_TRIES) {
      next.until = now + Guard.WINDOW;
      this.log.warn(`${next.count} wrong passwords from ${who}; refusing it for a minute`);
    } else this.log.warn(`Wrong client password from ${who}`);
    this.failures.set(who, next);
    if (this.failures.size > 10_000) this.failures.clear(); // don't grow without bound
    return "wrong";
  }
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((ok, fail) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        fail(new Error("too big"));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => ok(Buffer.concat(chunks).toString("utf8")));
    req.on("error", fail);
  });
}
