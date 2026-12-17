#!/usr/bin/env node
/**
 * Paperclip connector: puts the agents of a Paperclip instance
 * (github.com/paperclipai/paperclip) in the office, with their tasks,
 * approvals, errors and spend. Polls Paperclip's REST API; read-only.
 */
import { parseArgs } from "node:util";
import { APP_VERSION, OfficeConnector, PROTOCOL_VERSION } from "@agent-office/connector-sdk";
import { PaperclipMapper, type Snapshot } from "./mapper.ts";
import { PaperclipClient, type Company, type Issue } from "./paperclip.ts";

const USAGE = `agent-office-paperclip ${APP_VERSION} (protocol ${PROTOCOL_VERSION})

Shows the agents of a Paperclip instance in an Agent Office.

Usage: agent-office-paperclip [options]

  -p, --paperclip <url>  Paperclip, e.g. http://localhost:3100      [env PAPERCLIP_URL]
      --ui-url <url>     public Paperclip origin for browser links [env PAPERCLIP_UI_URL]
  -k, --key <key>        Paperclip board API key; not needed in local trusted mode
                         [env PAPERCLIP_API_KEY]
  -c, --company <id>     only this company (id or issue prefix); repeatable. Default: all
  -u, --url <url>        the office server       [env AGENT_OFFICE_URL, default http://localhost:4300]
      --token <token>    office connector token  [env AGENT_OFFICE_TOKEN]
      --source <name>    connector name          [default paperclip]
  -i, --interval <s>     seconds between polls   [default 5]
      --once             poll once, print the events, and exit (doesn't send them)
  -v, --version          print the version
  -h, --help             show this help
`;

const { values: args } = parseArgs({
  options: {
    paperclip: { type: "string", short: "p", default: process.env.PAPERCLIP_URL ?? "http://localhost:3100" },
    "ui-url": { type: "string", default: process.env.PAPERCLIP_UI_URL },
    key: { type: "string", short: "k", default: process.env.PAPERCLIP_API_KEY },
    company: { type: "string", short: "c", multiple: true },
    url: { type: "string", short: "u", default: process.env.AGENT_OFFICE_URL ?? "http://localhost:4300" },
    token: { type: "string", default: process.env.AGENT_OFFICE_TOKEN },
    source: { type: "string", default: "paperclip" },
    interval: { type: "string", short: "i", default: "5" },
    once: { type: "boolean" },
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

const log = (msg: string) => console.log(`${new Date().toISOString().slice(11, 19)}  ${msg}`);
const paperclip = new PaperclipClient(args.paperclip!, args.key);
let uiBase = paperclip.base;
if (args["ui-url"]) {
  const url = URL.parse(args["ui-url"]);
  if (!url || !["http:", "https:"].includes(url.protocol)) {
    console.error("--ui-url requires an absolute HTTP or HTTPS URL");
    process.exit(2);
  }
  uiBase = url.origin;
}
const mapper = new PaperclipMapper(uiBase);
const interval = Math.max(1, Number(args.interval) || 5) * 1000;
const officeUrl = /^https?:\/\//.test(args.url!) ? args.url! : `http://${args.url}`;

const office = new OfficeConnector({
  url: officeUrl,
  source: args.source!,
  token: args.token,
  onError: (e) => problem(`Office: ${e.message}`),
  onReconnect: () => {
    log(`Office: reconnected to ${officeUrl}`);
    resend = true;
  },
});

/** Per company: the newest updatedAt we've seen, so each poll fetches only changed issues. */
const cursors = new Map<string, string>();
let companies: Company[] = [];
let companiesAt = 0;
let resend = false;
let lastProblem = "";
let polls = 0;

function problem(msg: string) {
  if (msg !== lastProblem) log(`⚠ ${msg}`);
  lastProblem = msg;
}

async function loadCompanies(): Promise<Company[]> {
  const all = await paperclip.companies();
  if (!args.company?.length) return all.filter((c) => c.status !== "archived");
  const wanted = args.company.map((c) => c.toLowerCase());
  const found = all.filter((c) => wanted.includes(c.id.toLowerCase()) || wanted.includes(c.issuePrefix.toLowerCase()));
  const missing = args.company.filter((w) => !found.some((c) => c.id.toLowerCase() === w.toLowerCase() || c.issuePrefix.toLowerCase() === w.toLowerCase()));
  if (missing.length) problem(`No Paperclip company matches ${missing.join(", ")} (have: ${all.map((c) => c.issuePrefix).join(", ") || "none"})`);
  return found;
}

async function snapshot(): Promise<Snapshot> {
  // Companies rarely change; refresh them every minute.
  if (!companies.length || Date.now() - companiesAt > 60_000) {
    companies = await loadCompanies();
    companiesAt = Date.now();
  }
  // Every 5 minutes (and at first), also fetch every open issue, to heal anything a missed poll lost.
  const full = polls % Math.max(1, Math.round(300_000 / interval)) === 0;
  const per = await Promise.all(companies.map(async (c) => {
    const since = cursors.get(c.id);
    const [agents, changed, open, approvals] = await Promise.all([
      paperclip.agents(c.id),
      since ? paperclip.issues(c.id, since) : Promise.resolve([]),
      full || !since ? paperclip.issues(c.id) : Promise.resolve(null),
      paperclip.pendingApprovals(c.id),
    ]);
    const issues = open ? dedupe([...changed, ...open]) : changed;
    advance(c.id, issues);
    return { id: c.id, agents, issues, approvals, complete: !!open };
  }));
  return {
    companies,
    agents: per.flatMap((p) => p.agents),
    issues: per.flatMap((p) => p.issues),
    approvals: per.flatMap((p) => p.approvals),
    complete: per.filter((p) => p.complete).map((p) => p.id),
  };
}

/** Latest version of each issue. */
const dedupe = (issues: Issue[]) => [...new Map(issues.sort((a, b) => a.updatedAt.localeCompare(b.updatedAt)).map((i) => [i.id, i])).values()];

/** Uses Paperclip's own timestamps (not our clock), minus a second of overlap; repeats are harmless. */
function advance(companyId: string, issues: Issue[]) {
  const newest = issues.reduce((m, i) => (i.updatedAt > m ? i.updatedAt : m), cursors.get(companyId) ?? "");
  if (!newest) return cursors.set(companyId, new Date(Date.now() - 60_000).toISOString());
  cursors.set(companyId, new Date(Date.parse(newest) - 1000).toISOString());
}

async function poll(): Promise<void> {
  try {
    const s = await snapshot();
    polls++;
    if (resend) {
      // The office may have forgotten them (e.g. restarted without its state): say it all again.
      mapper.hellos.clear();
      mapper.statuses.clear();
      resend = false;
    }
    const events = mapper.update(s);
    if (args.once) {
      for (const e of events) console.log(JSON.stringify(e));
      process.exit(0);
    }
    for (const e of events) office.send(e);
    if (lastProblem.startsWith("Paperclip") || lastProblem.startsWith("Can't reach Paperclip") || polls === 1) {
      const n = mapper.present(s).length;
      log(`Paperclip: watching ${n} agent${n === 1 ? "" : "s"} in ${companies.map((c) => c.name).join(", ") || "no companies"}`);
      if (lastProblem && !lastProblem.startsWith("Office")) lastProblem = "";
    }
  } catch (err) {
    problem((err as Error).message);
    if (args.once) process.exit(1);
  }
}

log(`agent-office-paperclip ${APP_VERSION}: ${paperclip.base} → ${officeUrl} as "${args.source}"`);
if (!args.once) office.start();
let timer: ReturnType<typeof setTimeout>;
const loop = async () => {
  await poll();
  timer = setTimeout(loop, interval);
};
void loop();

async function shutdown() {
  clearTimeout(timer);
  office.stop();
  for (const id of mapper.hellos.keys()) office.bye(id);
  await office.flush();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
