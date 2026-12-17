/**
 * HTTP API for connectors, WebSocket stream for clients, and static hosting
 * for the browser client.
 *
 *   POST /api/v1/events   connector batches (EventBatch)
 *   GET  /api/v1/agents   who is in the office right now
 *   GET  /api/v1/health   liveness
 *   GET  /ws              WebSocket: InitMessage, then PatchMessages
 *   GET  /*               the client (packages/client/dist)
 */
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import { timingSafeEqual } from "node:crypto";
import { WebSocketServer, type WebSocket } from "ws";
import type { ServerMessage } from "@agent-office/protocol";
import type { Hub } from "../hub.ts";
import type { Office } from "../sim/office.ts";
import type { Logger } from "../util/log.ts";

const MAX_BODY = 1 << 20;
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".map": "application/json",
};

export interface HttpOptions {
  hub: Hub;
  office: Office;
  log: Logger;
  clientDir: string;
  now: () => number;
}

export function createHttpServer({ hub, office, log, clientDir, now }: HttpOptions): { server: Server; broadcast: (m: ServerMessage) => void; clients: () => number } {
  const root = resolve(clientDir);

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://office");
      if (url.pathname === "/api/v1/events") return await events(req, res);
      if (url.pathname === "/api/v1/health") return json(res, 200, { ok: true, agents: office.ids().length, clients: wss.clients.size });
      if (url.pathname === "/api/v1/agents") {
        const init = office.init(hub.sourceViews());
        return json(res, 200, { agents: init.people.map(({ id, name, source, team, role, st, act, level }) => ({ id, name, source, team, role, status: st, activity: act, level })), sources: init.sources });
      }
      if (url.pathname.startsWith("/api/")) return json(res, 404, { ok: false, error: "Not found" });
      return serveStatic(url.pathname, res);
    } catch (err) {
      log.error(`HTTP ${req.method} ${req.url}: ${(err as Error).message}`);
      if (!res.headersSent) json(res, 500, { ok: false, error: "Internal error" });
    }
  });

  async function events(req: IncomingMessage, res: ServerResponse) {
    if (req.method !== "POST") return json(res, 405, { ok: false, error: "POST only" });
    if (!authorised(req)) return json(res, 401, { ok: false, accepted: 0, errors: ["Missing or wrong bearer token"] });
    let body: unknown;
    try {
      body = JSON.parse(await readBody(req));
    } catch (err) {
      return json(res, 400, { ok: false, accepted: 0, errors: [(err as Error).message === "too big" ? "Body over 1 MB" : "Body is not valid JSON"] });
    }
    const result = hub.ingest(body, now());
    json(res, result.accepted || result.ok ? 200 : 400, result);
  }

  function authorised(req: IncomingMessage): boolean {
    const tokens = hub.config.connectors.tokens;
    if (!tokens.length) return true;
    const given = Buffer.from((req.headers.authorization ?? "").replace(/^Bearer\s+/i, ""));
    return tokens.some((t) => {
      const want = Buffer.from(t);
      return want.length === given.length && timingSafeEqual(want, given);
    });
  }

  function serveStatic(pathname: string, res: ServerResponse) {
    if (!existsSync(join(root, "index.html"))) {
      res.writeHead(503, { "content-type": "text/plain; charset=utf-8" });
      return res.end("The client has not been built yet. Run `npm run build` and reload.");
    }
    let file = normalize(join(root, decodeURIComponent(pathname)));
    if (!file.startsWith(root)) return json(res, 403, { ok: false });
    if (!existsSync(file) || statSync(file).isDirectory()) file = join(root, "index.html");
    res.writeHead(200, {
      "content-type": TYPES[extname(file)] ?? "application/octet-stream",
      "cache-control": extname(file) === ".html" ? "no-cache" : "public, max-age=3600",
    });
    createReadStream(file).pipe(res);
  }

  // Clients.
  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, socket, head) => {
    if (new URL(req.url ?? "/", "http://office").pathname !== "/ws") return socket.destroy();
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
  });
  wss.on("connection", (ws: WebSocket) => {
    send(ws, office.init(hub.sourceViews()));
    ws.on("error", () => ws.terminate());
  });

  // Drop clients that stop answering pings.
  const alive = new WeakSet<WebSocket>();
  wss.on("connection", (ws) => {
    alive.add(ws);
    ws.on("pong", () => alive.add(ws));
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
  return { server, broadcast, clients: () => wss.clients.size };
}

function send(ws: WebSocket, m: ServerMessage) {
  ws.send(JSON.stringify(m));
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
