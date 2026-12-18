#!/usr/bin/env node
/**
 * Claude Code connector: every Claude Code session on this machine becomes an
 * agent in the office. Claude Code posts its hook events here (see install.ts);
 * this keeps track of the sessions and tells the office server.
 */
import { createServer } from "node:http";
import { hostname } from "node:os";
import { parseArgs } from "node:util";
import { APP_VERSION, OfficeConnector, PROTOCOL_VERSION, type ConnectorEvent } from "@agent-office/connector-sdk";
import { defaultMode, hookUrl, hooksFor, read, userSettings, withHooks, without, write } from "./install.ts";
import { Sessions, type Hook } from "./sessions.ts";
import { startDesktop } from "./desktop.ts";

const host = hostname().replace(/\.(local|lan|home)$/i, "");

const USAGE = `agent-office-claude ${APP_VERSION} (protocol ${PROTOCOL_VERSION})

Shows this machine's Claude Code sessions in an Agent Office.

Usage:
  agent-office-claude [options]             run the connector (keep it running)
  agent-office-claude install [options]     add the hooks to Claude Code's settings
  agent-office-claude uninstall [options]   remove them again
  agent-office-claude hooks [options]       print the hooks, e.g. for claude --settings

Options:
  -u, --url <url>        the office server         [env AGENT_OFFICE_URL, default http://localhost:4300]
      --token <token>    office connector token    [env AGENT_OFFICE_TOKEN]
      --source <name>    connector name            [default claude-code@${host}]
      --team <name>      office team for this machine's agents   [default Claude]
  -p, --port <port>      local port Claude Code posts to          [default 4319]
      --private          hide prompts, commands and file names; show only the kind of work
      --no-subagents     don't show subagents as helpers
      --desktop-chat     also watch Claude Desktop Chat (macOS and Windows)
      --idle <minutes>   sessions with no activity this long leave the office   [default 60]
      --settings <file>  settings file for install/uninstall      [default ~/.claude/settings.json]
      --http             install hooks that post directly, instead of via curl. Claude Code then
                         logs an error for each event while the connector isn't running.
  -v, --version          print the version
  -h, --help             show this help
`;

const { values: args, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    url: { type: "string", short: "u", default: process.env.AGENT_OFFICE_URL ?? "http://localhost:4300" },
    token: { type: "string", default: process.env.AGENT_OFFICE_TOKEN },
    source: { type: "string", default: `claude-code@${host}` },
    team: { type: "string", default: "Claude" },
    port: { type: "string", short: "p", default: "4319" },
    private: { type: "boolean" },
    "no-subagents": { type: "boolean" },
    "desktop-chat": { type: "boolean", default: process.env.AGENT_OFFICE_CLAUDE_DESKTOP_CHAT === "1" },
    idle: { type: "string", default: "60" },
    settings: { type: "string", default: userSettings() },
    http: { type: "boolean" },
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

const port = Number(args.port);
const mode = args.http ? "http" : defaultMode();
const command = positionals[0] ?? "run";
try {
  if (command === "hooks") {
    console.log(JSON.stringify(hooksFor(port, mode), null, 2));
    process.exit(0);
  }
  if (command === "install") {
    const backup = write(args.settings!, withHooks(read(args.settings!), port, mode));
    console.log(`Added Agent Office hooks to ${args.settings} (posting to ${hookUrl(port)}).`);
    if (backup) console.log(`The original is saved as ${backup}.`);
    console.log("New Claude Code sessions will show up once `agent-office-claude` is running.");
    process.exit(0);
  }
  if (command === "uninstall") {
    write(args.settings!, without(read(args.settings!)));
    console.log(`Removed Agent Office hooks from ${args.settings}.`);
    process.exit(0);
  }
  if (command !== "run") throw new Error(`Unknown command "${command}". Try --help.`);
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}

// ─── Run ─────────────────────────────────────────────────────────────────────

const log = (msg: string) => console.log(`${new Date().toISOString().slice(11, 19)}  ${msg}`);
const officeUrl = /^https?:\/\//.test(args.url!) ? args.url! : `http://${args.url}`;
const sessions = new Sessions({
  team: args.team!,
  private: !!args.private,
  subagents: !args["no-subagents"],
  idleMs: Math.max(1, Number(args.idle) || 60) * 60_000,
});
let lastProblem = "";
const office = new OfficeConnector({
  url: officeUrl,
  source: args.source!,
  token: args.token,
  onError: (e) => {
    if (e.message !== lastProblem) log(`⚠ Office: ${e.message}`);
    lastProblem = e.message;
  },
  onReconnect: () => {
    lastProblem = "";
    log(`Office: reconnected to ${officeUrl}`);
    send(sessions.resend());
  },
});
const send = (events: ConnectorEvent[]) => {
  for (const e of events) office.send(e);
};

let hooksSeen = 0;
const MAX_BODY = 8 << 20; // Write hooks carry whole files
const server = createServer((req, res) => {
  const path = new URL(req.url ?? "/", "http://x").pathname;
  if (path === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ ok: true, sessions: sessions.sessions.size, hooks: hooksSeen }));
  }
  if (path !== "/hook" || req.method !== "POST") {
    res.writeHead(404).end();
    return;
  }
  const chunks: Buffer[] = [];
  let size = 0;
  req.on("data", (c: Buffer) => {
    size += c.length;
    if (size <= MAX_BODY) chunks.push(c);
  });
  req.on("end", () => {
    // Answer straight away with no body: no decision, so Claude Code carries on as normal.
    res.writeHead(204).end();
    if (size > MAX_BODY) return;
    let hook: Hook;
    try {
      hook = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Hook;
    } catch {
      return;
    }
    hooksSeen++;
    if (hooksSeen === 1) log("Receiving hooks from Claude Code");
    const before = sessions.sessions.size;
    send(sessions.handle(hook, Date.now()));
    if (sessions.sessions.size !== before) log(`${sessions.sessions.size} Claude Code session${sessions.sessions.size === 1 ? "" : "s"} in the office`);
  });
});

server.listen(port, "127.0.0.1", () => {
  log(`agent-office-claude ${APP_VERSION}: listening for Claude Code hooks on ${hookUrl(port)}`);
  log(`Sending to ${officeUrl} as "${args.source}"${args.private ? " (private: no prompts, commands or file names)" : ""}`);
  try {
    const installed = JSON.stringify(read(args.settings!).hooks ?? {}).includes(hookUrl(port));
    if (!installed) log(`Hooks aren't in ${args.settings} yet. Run \`agent-office-claude install\` to add them.`);
  } catch {
    /* unreadable settings: install will say why */
  }
});
server.on("error", (err) => {
  console.error(`Could not listen on 127.0.0.1:${port}: ${err.message}`);
  process.exit(1);
});

office.start();
const stopDesktop = args["desktop-chat"] ? startDesktop({
  url: officeUrl, token: args.token, team: args.team!,
  source: args.source!.startsWith("claude-code@") ? `claude-chat@${args.source!.slice(12)}` : `${args.source}-chat`,
}, log) : undefined;
const sweeper = setInterval(() => send(sessions.sweep(Date.now())), 30_000);

async function shutdown() {
  clearInterval(sweeper);
  server.close();
  office.stop();
  for (const id of sessions.present()) office.bye(id);
  await Promise.all([office.flush(), stopDesktop?.()]);
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
