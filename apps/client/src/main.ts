#!/usr/bin/env node
/**
 * Agent Office client: shows an office running on an Agent Office server,
 * which may be on another machine.
 *
 * It serves the office UI on this machine (localhost by default), opens it in
 * your browser, and relays the server's live stream to it. The browser only
 * ever talks to this process, so the server address and password stay here.
 * If the office needs a password and none was given, the page asks for it;
 * it is kept in memory only.
 */
import { spawn } from "node:child_process";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { parseArgs } from "node:util";
import WebSocket, { WebSocketServer } from "ws";
import { APP_VERSION, CLOSE_CODES as CLOSE, PROTOCOL_VERSION, type LoginRequest, type ServerInfo } from "@agent-office/protocol";
import { embedded, getAsset } from "./assets.ts";
import { endpoints } from "./server-url.ts";
import { fetchUpdate, type UpdateInfo } from "./update.ts";

const USAGE = `agent-office-client ${APP_VERSION} (protocol ${PROTOCOL_VERSION})

Usage: agent-office-client [options]

  -s, --server <url>    the office server, e.g. office.lan:4300 or https://office.example.com
                        [env AGENT_OFFICE_SERVER, default localhost:4300]
      --password <pw>   the office password, if it has one; otherwise the page asks
                        [env AGENT_OFFICE_PASSWORD]
  -p, --port <port>     local port for the UI                       [default 4400]
      --host <addr>     local address for the UI                    [default 127.0.0.1]
      --no-open         don't open a browser
  -v, --version         print the version
  -h, --help            show this help
`;

const { values: args } = parseArgs({
  options: {
    server: { type: "string", short: "s", default: process.env.AGENT_OFFICE_SERVER ?? "localhost:4300" },
    password: { type: "string", default: process.env.AGENT_OFFICE_PASSWORD },
    port: { type: "string", short: "p", default: "4400" },
    host: { type: "string", default: "127.0.0.1" },
    "no-open": { type: "boolean" },
    version: { type: "boolean", short: "v" },
    help: { type: "boolean", short: "h" },
  },
});
if (args.help) {
  console.log(USAGE);
  process.exit(0);
}
if (args.version) {
  console.log(APP_VERSION);
  process.exit(0);
}

let server: ReturnType<typeof endpoints>;
try {
  server = endpoints(args.server!);
} catch (err) {
  console.error((err as Error).message);
  process.exit(2);
}
let password = args.password ?? "";
/**
 * Why the server won't let us in, while we know it won't. Relaying stops until
 * the page logs in again, so a wrong password isn't retried into a lockout.
 */
let refusal = "";
const headers = (): Record<string, string> => ({
  "user-agent": `agent-office-client/${APP_VERSION}`,
  ...(password ? { authorization: `Bearer ${password}` } : {}),
});
const log = (msg: string) => console.log(`${new Date().toISOString().slice(11, 19)}  ${msg}`);

let updateCache: { at: number; value: UpdateInfo | null } | undefined;
async function updateInfo(): Promise<UpdateInfo | null> {
  const maxAge = updateCache?.value ? 6 * 60 * 60 * 1000 : 15 * 60 * 1000;
  if (updateCache && Date.now() - updateCache.at < maxAge) return updateCache.value;
  try {
    const value = await fetchUpdate(APP_VERSION);
    updateCache = { at: Date.now(), value };
    return value;
  } catch {
    // Update checks are optional and must never get in the way of the office.
    updateCache = { at: Date.now(), value: null };
    return null;
  }
}


// ─── Local UI ────────────────────────────────────────────────────────────────

const http = createServer(async (req, res) => {
  const path = new URL(req.url ?? "/", "http://client").pathname;
  if (path === "/login" && req.method === "POST") return void login(req, res);
  if (path === "/update.json") {
    const update = await updateInfo();
    res.writeHead(update ? 200 : 204, { "content-type": "application/json", "cache-control": "no-store" });
    return res.end(update ? JSON.stringify(update) : undefined);
  }
  if (path === "/client.json") {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ version: APP_VERSION, protocol: PROTOCOL_VERSION, server: server.base }));
  }
  const asset = getAsset(path === "/" ? "/index.html" : path) ?? getAsset("/index.html");
  if (!asset) {
    res.writeHead(503, { "content-type": "text/plain; charset=utf-8" });
    return res.end("The UI has not been built. Run `npm run build -w @agent-office/client`.");
  }
  // File names don't change between versions, so always revalidate (it's local, so it's cheap).
  res.writeHead(200, { "content-type": asset.type, "cache-control": "no-cache" });
  res.end(asset.body);
});

// ─── Relay ───────────────────────────────────────────────────────────────────

const local = new WebSocketServer({ noServer: true });
http.on("upgrade", (req: IncomingMessage, socket, head) => {
  // A third-party page must not be able to send commands through a logged-in socket.
  const origin = req.headers.origin;
  if (origin && origin !== `http://${req.headers.host}` && origin !== `https://${req.headers.host}`) return socket.destroy();
  if (new URL(req.url ?? "/", "http://client").pathname !== "/ws") return socket.destroy();
  local.handleUpgrade(req, socket, head, (ws) => relay(ws));
});

let lastProblem = "";
function relay(browser: WebSocket): void {
  if (refusal) return browser.close(CLOSE.refused, refusal);
  const upstream = new WebSocket(server.ws, { headers: headers(), handshakeTimeout: 10_000 });
  let answered = false;
  upstream.on("open", () => {
    if (lastProblem) log(`Reconnected to ${server.base}`);
    lastProblem = "";
  });
  upstream.on("message", (data, isBinary) => {
    if (browser.readyState === WebSocket.OPEN) browser.send(data, { binary: isBinary });
  });
  upstream.on("unexpected-response", (_req, res) => {
    answered = true;
    const refused = res.statusCode === 401 || res.statusCode === 429;
    const why = !refused ? `The server answered ${res.statusCode}` : refusalFor(res.statusCode!);
    if (refused) refuse(why);
    else problem(why);
    browser.close(refused ? CLOSE.refused : CLOSE.unreachable, why);
    upstream.terminate();
  });
  upstream.on("error", (err) => {
    if (answered) return; // already explained by unexpected-response
    const why = `Can't reach ${server.base} (${(err as NodeJS.ErrnoException).code ?? err.message})`;
    problem(why);
    if (browser.readyState === WebSocket.OPEN) browser.close(CLOSE.unreachable, why.slice(0, 120));
  });
  upstream.on("close", (code, reason) => {
    if (code === CLOSE.loggedOut) {
      // The password changed on the server: ask for the new one.
      refuse(reason.toString() || "The office password changed");
      if (browser.readyState === WebSocket.OPEN) browser.close(CLOSE.refused, refusal);
    } else if (browser.readyState === WebSocket.OPEN) browser.close(CLOSE.unreachable, "The server closed the connection");
  });
  browser.on("message", (data, isBinary) => {
    if (upstream.readyState === WebSocket.OPEN) upstream.send(data, { binary: isBinary });
  });
  browser.on("close", () => upstream.terminate());
  browser.on("error", () => upstream.terminate());
}

const refusalFor = (status: number) =>
  status === 429 ? "Too many wrong passwords; try again in a minute" : password ? "Wrong password" : "This office needs a password";

function refuse(why: string): void {
  if (why !== refusal) log(`⚠ ${why}. Waiting for a password in the browser${args.password ? "" : " (or start with --password)"}.`);
  refusal = why;
}

/** The page's password box posts here; we check it with the server and keep it if it works. */
async function login(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const reply = (status: number, error?: string) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: status === 200, error }));
  };
  let body: LoginRequest;
  try {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    body = JSON.parse(Buffer.concat(chunks).toString("utf8").slice(0, 4096)) as LoginRequest;
  } catch {
    return reply(400, "Bad request");
  }
  try {
    const up = await fetch(server.login, {
      method: "POST",
      headers: { ...headers(), "content-type": "application/json" },
      body: JSON.stringify({ password: String(body.password ?? "") }),
      signal: AbortSignal.timeout(8000),
    });
    if (up.ok) {
      password = String(body.password);
      refusal = "";
      log("Logged in");
      return reply(200);
    }
    const why = up.status === 429 ? refusalFor(429) : up.status === 401 ? "Wrong password" : `The server answered ${up.status}`;
    if (up.status === 429) refusal = why;
    return reply(up.status === 429 ? 429 : 401, why);
  } catch {
    return reply(502, `Can't reach ${server.base}`);
  }
}

function problem(why: string): void {
  if (why !== lastProblem) log(`⚠ ${why}. Retrying while the office is open.`);
  lastProblem = why;
}

/** Say early whether the server is there and speaks our protocol. */
async function checkServer(): Promise<void> {
  try {
    const res = await fetch(server.info, { headers: headers(), signal: AbortSignal.timeout(5000) });
    const info = (await res.json()) as ServerInfo;
    if (info.protocol !== PROTOCOL_VERSION) {
      log(`⚠ ${server.base} is agent-office-server ${info.version} (protocol ${info.protocol}); this client speaks protocol ${PROTOCOL_VERSION}. Upgrade the older one.`);
    } else log(`Server: "${info.name}" at ${server.base} (agent-office-server ${info.version})`);
    if (info.passwordRequired && !password) return refuse(refusalFor(401));
    if (info.passwordRequired) {
      const auth = await fetch(server.agents, { headers: headers(), signal: AbortSignal.timeout(5000) });
      if (auth.status === 401 || auth.status === 429) refuse(refusalFor(auth.status));
    }
  } catch (err) {
    problem(`Can't reach ${server.base} yet (${(err as Error).cause ? ((err as Error).cause as NodeJS.ErrnoException).code : (err as Error).message})`);
  }
}

// ─── Start ───────────────────────────────────────────────────────────────────

function openBrowser(url: string): void {
  const [cmd, ...rest] =
    process.platform === "darwin" ? ["open", url] : process.platform === "win32" ? ["cmd", "/c", "start", "", url] : ["xdg-open", url];
  try {
    spawn(cmd, rest, { stdio: "ignore", detached: true }).on("error", () => {}).unref();
  } catch {
    /* no browser to open; the URL is printed */
  }
}

const port = Number(args.port);
http.listen(port, args.host, () => {
  const shown = args.host === "0.0.0.0" || args.host === "::" ? "localhost" : args.host;
  const url = `http://${shown}:${port}`;
  log(`agent-office-client ${APP_VERSION}${embedded ? "" : " (dev)"}: open ${url}`);
  if (args.host !== "127.0.0.1" && args.host !== "localhost") {
    log("⚠ The UI is reachable from other machines. Once logged in, anyone who can reach it can watch the office.");
  }
  void checkServer();
  if (!args["no-open"]) openBrowser(url);
});
http.on("error", (err) => {
  console.error(`Could not listen on ${args.host}:${port}: ${err.message}`);
  process.exit(1);
});

const stop = () => {
  for (const ws of local.clients) ws.terminate();
  http.close();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
