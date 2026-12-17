#!/usr/bin/env node
/**
 * Agent Office server.
 *
 *   node packages/server/src/main.ts [--config office.yaml] [--port 4300] [--host 0.0.0.0]
 */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { ConfigStore } from "./config/store.ts";
import { Hub } from "./hub.ts";
import { createHttpServer } from "./net/http.ts";
import { Office } from "./sim/office.ts";
import { loadState, saveState } from "./state.ts";
import { consoleLogger as log } from "./util/log.ts";

const { values: args } = parseArgs({
  options: {
    config: { type: "string", short: "c", default: process.env.AGENT_OFFICE_CONFIG ?? "office.yaml" },
    port: { type: "string", short: "p" },
    host: { type: "string" },
  },
});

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
  cats: config.office.cats,
  saved: loadState(statePath),
});
const hub = new Hub(store, office, log);

const clientDir = fileURLToPath(new URL("../../client/dist", import.meta.url));
const { server, broadcast } = createHttpServer({
  hub, office, log, clientDir, now,
});
office.on((patch) => broadcast(patch));

store.on("change", (cfg) => {
  const before = { speed: office.speed, tz: office.timezone };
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
  log.info(`Agent Office "${config.office.name}" is open at http://${shown}:${port}`);
  log.info(`Config: ${store.path}`);
  log.info(`Connectors post to http://${shown}:${port}/api/v1/events`);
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
