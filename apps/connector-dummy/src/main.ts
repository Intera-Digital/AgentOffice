#!/usr/bin/env node
/**
 * A pretend team of agents, for trying the office without real ones.
 *
 *   agent-office-dummy --agents 12 --url http://office.lan:4300
 *
 * While it runs, type a command and press Enter:
 *   add [n]   hire n more agents        remove [n]   let n agents go
 *   ask       someone needs a decision  fail         someone's run crashes
 *   block     someone gets stuck        done         someone finishes a task
 *   pause     someone is switched off   status       show who is doing what
 */
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { APP_VERSION, OfficeConnector, PROTOCOL_VERSION, type AgentState, type TaskRef } from "@agent-office/connector-sdk";

const USAGE = `agent-office-dummy ${APP_VERSION} (protocol ${PROTOCOL_VERSION})

A pretend team of agents for trying out an Agent Office server.

Usage: agent-office-dummy [options]

  -u, --url <url>       the office server              [env AGENT_OFFICE_URL, default http://localhost:4300]
      --token <token>   connector token, if required   [env AGENT_OFFICE_TOKEN]
      --source <name>   connector name; agent ids are scoped to it   [default dummy]
  -n, --agents <n>      how many agents                [default 12]
      --speed <x>       time multiplier                [default 1]
      --seed <n>        repeatable randomness
  -v, --version         print the version
  -h, --help            show this help

While running, type: add [n], remove [n], ask, fail, block, done, pause, meet, status, quit
`;

const { values: args } = parseArgs({
  options: {
    url: { type: "string", short: "u", default: process.env.AGENT_OFFICE_URL ?? "http://localhost:4300" },
    source: { type: "string", default: "dummy" },
    agents: { type: "string", short: "n", default: "12" },
    token: { type: "string", default: process.env.AGENT_OFFICE_TOKEN },
    speed: { type: "string", default: "1" },
    seed: { type: "string" },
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
const url = /^https?:\/\//.test(args.url!) ? args.url! : `http://${args.url}`;

const NAMES = "Mara Otis Pip Juno Bram Cleo Wren Idris Tova Felix Nell Soren Ada Kofi Lark Mina Rufus Esme Hugo Zadie Bo Anya Cass Dmitri Elke Finn Greta Hari Ivo Jun Kit Leda Milo Nora Orla Penn Quin Rosa Sol Tam Uma Vic Willa Xan Yara Zeb".split(" ");
const TEAMS: Array<{ name: string; lead: string; roles: string[] }> = [
  { name: "Platform", lead: "Tech lead", roles: ["Backend engineer", "Frontend engineer", "Mobile engineer", "SRE"] },
  { name: "Growth", lead: "Growth lead", roles: ["Copywriter", "Social", "SEO"] },
  { name: "Product", lead: "Product lead", roles: ["Analyst", "Designer"] },
  { name: "Research", lead: "Research lead", roles: ["Researcher", "Data scientist"] },
  { name: "Quality", lead: "QA lead", roles: ["Tester"] },
];
const TASKS = ["Fix basket rounding", "Guest checkout", "Retry failed cards", "Tidy error copy", "Index product titles", "Typo tolerance", "Filter chips", "Launch post", "Weekly numbers", "Crash reporting", "Deep links", "Release checklist", "Cache hot searches", "Competitor roundup", "Onboarding emails", "Icon refresh", "Load test payments", "Audit logging", "Interview notes", "Pricing page"];
const TOOLS = ["Read", "Edit", "Bash", "WebSearch", "Grep", "Write"];
const ASKS = ["Spend $40 on a load-testing run?", "Merge without a second review?", "Email 200 beta users?", "Delete the old staging database?", "Add a new date library?"];
const ERRORS = ["Process exited with code 1", "Timed out after 600s", "Rate limited by the API", "Out of memory"];

interface Dummy {
  id: string;
  name: string;
  team: string;
  role: string;
  lead: boolean;
  reportsTo?: string;
  state: AgentState;
  task: TaskRef | null;
  next: number;
  spent: number;
}

let seed = args.seed ? Number(args.seed) : Math.floor(Math.random() * 1e9);
const random = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)];
const between = (a: number, b: number) => a + random() * (b - a);
const speed = Math.max(0.1, Number(args.speed) || 1);

const office = new OfficeConnector({
  url,
  source: args.source!,
  token: args.token,
  onError: (e) => console.error(`⚠ ${e.message}`),
  onReconnect: () => console.log(`Reconnected to ${url}`),
});

const agents: Dummy[] = [];
let hired = 0;
let taskSeq = 0;

function hire(): Dummy {
  const n = hired++;
  const team = TEAMS[n % TEAMS.length];
  const lead = n < TEAMS.length;
  const name = NAMES[n % NAMES.length] + (n >= NAMES.length ? ` ${Math.floor(n / NAMES.length) + 1}` : "");
  const a: Dummy = {
    id: `agent-${n}`,
    name,
    team: team.name,
    role: lead ? team.lead : pick(team.roles),
    lead,
    reportsTo: lead ? undefined : `agent-${n % TEAMS.length}`,
    state: "idle",
    task: null,
    next: between(5, 60),
    spent: Math.round(random() * 2600),
  };
  agents.push(a);
  office.hello(a.id, { name: a.name, role: a.role, team: a.team, reportsTo: a.reportsTo });
  office.idle(a.id);
  return a;
}

function fire(): void {
  const a = agents.pop();
  if (a) office.bye(a.id, true);
}

const newTask = (): TaskRef => ({ id: `T-${++taskSeq}`, title: TASKS[taskSeq % TASKS.length] });
const status = (a: Dummy, state: AgentState, extra: Parameters<OfficeConnector["status"]>[2] = {}) => {
  a.state = state;
  office.status(a.id, state, { spent: a.spent, budget: 5000, ...extra });
};

function begin(a: Dummy, pair = random() < 0.25): void {
  const fresh = !a.task;
  a.task ??= newTask();
  status(a, "working", { task: a.task, tool: pick(TOOLS) });
  a.next = between(14, 46);
  // Sometimes a teammate joins in; agents on the same task meet in a meeting room.
  if (fresh && pair) {
    const mate = pick(agents.filter((o) => o !== a && o.state === "idle" && !o.task && o.team === a.team));
    if (mate) {
      mate.task = a.task;
      status(mate, "working", { task: a.task, tool: pick(TOOLS) });
      mate.next = a.next + between(-5, 5);
    }
  }
}

function finish(a: Dummy, outcome: "ask" | "fail" | "block" | "pass" | "done"): void {
  if (!a.task) a.task = newTask();
  const task = a.task;
  switch (outcome) {
    case "ask":
      status(a, "waiting", { task, ask: { id: `ask-${task.id}`, title: pick(ASKS), detail: `For ${task.id}, ${task.title}` } });
      a.next = between(40, 100);
      return;
    case "fail":
      status(a, "failed", { task, error: pick(ERRORS) });
      a.next = 25;
      return;
    case "block":
      status(a, "blocked", { task });
      a.next = 35;
      return;
    case "pass": {
      const other = pick(agents.filter((o) => o !== a && o.state === "idle" && !o.task));
      if (other) {
        office.handoff(a.id, other.id, task);
        other.task = task;
      } else office.done(a.id, task);
      break;
    }
    case "done":
      office.done(a.id, task);
  }
  a.task = null;
  status(a, "idle");
  a.next = between(10, 45);
}

function step(dt: number): void {
  for (const a of agents) {
    a.next -= dt;
    if (a.next > 0) {
      if (a.state === "working" && random() < dt * 0.15) {
        a.spent += 2;
        status(a, "working", { task: a.task!, tool: pick(TOOLS) });
      }
      continue;
    }
    if (a.state === "working") {
      const r = random();
      const asking = agents.filter((o) => o.state === "waiting").length;
      finish(a, r < 0.05 && asking < 4 ? "ask" : r < 0.12 ? "fail" : r < 0.19 ? "block" : r < 0.32 ? "pass" : "done");
    } else if (a.state === "paused") {
      a.next = between(30, 60);
      status(a, "idle");
    } else begin(a);
  }
}

/** Make something happen to a random agent, for demos. */
function force(what: string): void {
  const busy = agents.filter((a) => a.state === "working");
  const idle = agents.filter((a) => a.state === "idle");
  const a = pick(busy.length ? busy : idle.length ? idle : agents);
  if (!a) return console.log("Nobody here. Try `add`.");
  if (what === "meet") {
    const starter = pick(idle.filter((o) => agents.some((m) => m !== o && m.state === "idle" && m.team === o.team)));
    if (!starter) return console.log("Nobody free to meet. Try `add`.");
    begin(starter, true);
    return console.log(`${starter.name} called a meeting`);
  }
  if (what === "pause") {
    status(a, "paused");
    a.next = between(30, 60);
    return console.log(`${a.name} paused`);
  }
  if (a.state !== "working") begin(a);
  finish(a, what as "ask" | "fail" | "block" | "done");
  console.log(`${a.name}: ${what}`);
}

const count = Math.max(1, Math.min(300, Number(args.agents) || 12));
for (let i = 0; i < count; i++) hire();
// Start some of them busy so the office isn't empty-handed at first.
for (const a of agents) if (random() < 0.4) begin(a);
office.start();

let last = Date.now();
setInterval(() => {
  const now = Date.now();
  step(((now - last) / 1000) * speed);
  last = now;
}, 1000);

console.log(`agent-office-dummy ${APP_VERSION}: "${args.source}" sending ${count} agents to ${url}`);
console.log("Commands: add [n], remove [n], ask, fail, block, done, pause, meet, status, quit");

if (process.stdin.isTTY || !process.stdin.readableEnded) {
  createInterface({ input: process.stdin }).on("line", (line) => {
    const [cmd, n] = line.trim().split(/\s+/);
    const times = Math.max(1, Math.min(100, Number(n) || 1));
    switch (cmd) {
      case "add":
        for (let i = 0; i < times; i++) console.log(`Hired ${hire().name}`);
        break;
      case "remove":
        for (let i = 0; i < times; i++) fire();
        console.log(`${agents.length} agents left`);
        break;
      case "ask": case "fail": case "block": case "done": case "pause": case "meet":
        force(cmd);
        break;
      case "status":
        for (const a of agents) console.log(`${a.name.padEnd(10)} ${a.team.padEnd(9)} ${a.state.padEnd(8)} ${a.task?.title ?? ""}`);
        break;
      case "quit": case "exit":
        void shutdown();
        break;
      case "":
        break;
      default:
        console.log("Commands: add [n], remove [n], ask, fail, block, done, pause, meet, status, quit");
    }
  });
}

async function shutdown(): Promise<void> {
  office.stop();
  for (const a of agents) office.bye(a.id);
  await office.flush();
  process.exit(0);
}
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
