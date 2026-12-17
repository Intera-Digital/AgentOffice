#!/usr/bin/env node
/**
 * Agent Office server: receives agent events from connectors and streams the
 * office to clients. Headless; the client is a separate app.
 */
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { APP_VERSION, PROTOCOL_VERSION } from "@agent-office/protocol";
import { ConfigStore } from "./config/store.ts";
import { Hub } from "./hub.ts";
import { createHttpServer } from "./net/http.ts";
import { Office } from "./sim/office.ts";
import { loadState, saveState } from "./state.ts";
import { consoleLogger as log } from "./util/log.ts";

const USAGE = `agent-office-server ${APP_VERSION} (protocol ${PROTOCOL_VERSION})

Usage: agent-office-server [options]

  -c, --config <file>   office.yaml to use (created if missing)   [env AGENT_OFFICE_CONFIG]
  -p, --port <port>     override server.port
      --host <addr>     override server.host (0.0.0.0 = all interfaces)
  -v, --version         print the version
  -h, --help            show this help
`;

const { values: args } = parseArgs({
  options: {
    config: { type: "string", short: "c", default: process.env.AGENT_OFFICE_CONFIG ?? "office.yaml" },
    port: { type: "string", short: "p" },
    host: { type: "string" },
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

const now = () => Date.now() / 1000;
// Under `npm run -w`, the cwd is the package folder; resolve against where npm was run.
const store = new ConfigStore(resolve(process.env.INIT_CWD ?? process.cwd(), args.config!));
store.on("warning", (w) => log.warn(w));
store.on("error", (e) => log.error(`office.yaml not reloaded: ${e.message}`));

let config;
try {
  config = store.load();
} catch (err) {
  log.error((err as Error).message);
  process.exit(1);
}
const timezone = () => store.config.office.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
const statePath = store.relative(config.server.stateFile);

const office = new Office({
  name: config.office.name,
  timezone: timezone(),
  speed: config.office.speed,
  saved: loadState(statePath),
});
const hub = new Hub(store, office, log);
office.setOffice(hub.settings(config, timezone()));

const tls = config.server.tls ? { cert: store.relative(config.server.tls.cert), key: store.relative(config.server.tls.key) } : undefined;
let http;
try {
  http = createHttpServer({ hub, office, log, now, tls });
} catch (err) {
  log.error(`Could not read TLS files: ${(err as Error).message}`);
  process.exit(1);
}
const { server, broadcast, secure, disconnectAll } = http;
office.on((patch) => broadcast(patch));

let password = config.clients.password;
store.on("change", (cfg) => {
  const before = { speed: office.speed, tz: office.timezone };
  if (cfg.clients.password !== password) {
    password = cfg.clients.password;
    if (password) {
      log.info("Client password changed; viewers must log in again");
      disconnectAll("The office password changed");
    }
  }
  hub.reconfigure(cfg, timezone());
  log.info("Reloaded office.yaml");
  // Clock and speed are part of the initial handshake; resend it.
  if (before.speed !== office.speed || before.tz !== office.timezone) broadcast(office.init(hub.sourceViews()));
});
store.watch();

// The simulation runs continuously, connectors or not.
const ticker = setInterval(() => office.tick(now()), 200);
let lastSources = "";
const housekeeping = setInterval(() => {
  hub.sweep(now());
  const sources = hub.sourceViews();
  const key = JSON.stringify(sources.map((s) => [s.name, s.online, s.agents]));
  if (key !== lastSources) {
    lastSources = key;
    broadcast({ t: "sources", sources });
  }
}, 2000);
const saver = setInterval(() => persist(), 30_000);

function persist() {
  try {
    saveState(statePath, office.save());
  } catch (err) {
    log.error(`Could not save ${statePath}: ${(err as Error).message}`);
  }
}

const host = args.host ?? config.server.host;
const port = Number(args.port ?? config.server.port);
server.listen(port, host, () => {
  const shown = host === "0.0.0.0" || host === "::" ? "localhost" : host;
  const base = `${secure ? "https" : "http"}://${shown}:${port}`;
  log.info(`agent-office-server ${APP_VERSION}: "${config.office.name}" listening on ${base}`);
  log.info(`Config: ${store.path}`);
  log.info(`Clients connect to ${base}${config.clients.password ? " (password required)" : ""}`);
  log.info(`Connectors post to ${base}/api/v1/events${config.connectors.tokens.length ? " (token required)" : ""}`);
  if (host === "127.0.0.1" || host === "localhost") log.info("Only this machine can connect. Set server.host: 0.0.0.0 to allow others.");
  else {
    if (!config.clients.password) log.warn("Anyone who can reach this server can watch the office; set clients.password.");
    if (!config.connectors.tokens.length) log.warn("Anyone who can reach this server can send agents; set connectors.tokens.");
    if (!secure && config.clients.password) log.warn("The client password travels unencrypted; set server.tls or put the server behind HTTPS.");
  }
});
server.on("error", (err) => {
  log.error(`Server error: ${err.message}`);
  process.exit(1);
});

function shutdown() {
  log.info("Closing the office…");
  clearInterval(ticker);
  clearInterval(housekeeping);
  clearInterval(saver);
  persist();
  store.close();
  server.close();
  setTimeout(() => process.exit(0), 300).unref();
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
