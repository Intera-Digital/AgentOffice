#!/usr/bin/env node
/**
 * GitHub Actions connector: each runner is an agent in the office. When a
 * runner picks up a job, its agent gets to work on it. Polls GitHub's REST
 * API; read-only.
 */
import { execFileSync } from "node:child_process";
import { parseArgs } from "node:util";
import { APP_VERSION, OfficeConnector, PROTOCOL_VERSION } from "@agent-office/connector-sdk";
import { GitHubClient, GitHubError, type Runner } from "./github.ts";
import { ActionsMapper, type RepoJob, type Snapshot } from "./mapper.ts";

const USAGE = `agent-office-github ${APP_VERSION} (protocol ${PROTOCOL_VERSION})

Shows GitHub Actions runners in an Agent Office: when a runner picks up a
job, its agent gets to work on it.

Usage: agent-office-github [options]

  With no --repo or --org, discover runners in accessible repositories and organisations.

  -r, --repo <owner/name>  watch this repository; repeatable
  -o, --org <org>          watch the organisation's repositories with recent pushes,
                           and its self-hosted runners; repeatable
      --github-token <t>   GitHub token   [env GITHUB_TOKEN or GH_TOKEN, else \`gh auth token\`]
      --api <url>          GitHub API, for GitHub Enterprise Server [default https://api.github.com]
  -u, --url <url>          the office server       [env AGENT_OFFICE_URL, default http://localhost:4300]
      --token <token>      office connector token  [env AGENT_OFFICE_TOKEN]
      --source <name>      connector name          [default github]
  -i, --interval <s>       seconds between polls   [default 10]
      --linger <s>         seconds a runner with no jobs stays before leaving, and a
                           single-use runner whose job failed          [default 600]
      --once               poll once, print the events, and exit (doesn't send them)
  -v, --version            print the version
  -h, --help               show this help
`;

const { values: args } = parseArgs({
  options: {
    repo: { type: "string", short: "r", multiple: true },
    org: { type: "string", short: "o", multiple: true },
    "github-token": { type: "string", default: process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN },
    api: { type: "string", default: "https://api.github.com" },
    url: { type: "string", short: "u", default: process.env.AGENT_OFFICE_URL ?? "http://localhost:4300" },
    token: { type: "string", default: process.env.AGENT_OFFICE_TOKEN },
    source: { type: "string", default: "github" },
    interval: { type: "string", short: "i", default: "10" },
    linger: { type: "string", default: "600" },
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
const repos = (args.repo ?? []).map((r) => r.replace(/^https:\/\/github\.com\//, "").replace(/\.git$/, "").replace(/\/+$/, ""));
const orgs = args.org ?? [];
const bad = repos.filter((r) => !/^[\w.-]+\/[\w.-]+$/.test(r));
if (bad.length) {
  console.error(`Not a repository (want owner/name): ${bad.join(", ")}`);
  process.exit(2);
}

/** The token: given, from the environment, or from the GitHub CLI if it's signed in. */
function githubToken(): string | undefined {
  if (args["github-token"]) return args["github-token"];
  try {
    return execFileSync("gh", ["auth", "token"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || undefined;
  } catch {
    return undefined;
  }
}

const log = (msg: string) => console.log(`${new Date().toISOString().slice(11, 19)}  ${msg}`);
const token = githubToken();
const automatic = !repos.length && !orgs.length;
if (automatic && !token) {
  console.error("Runner discovery needs GitHub credentials. Sign in with gh auth login or set GITHUB_TOKEN.");
  process.exit(2);
}
const github = new GitHubClient(token, args.api);
const mapper = new ActionsMapper({ linger: Math.max(0, Number(args.linger) || 0) });
const interval = Math.max(2, Number(args.interval) || 10) * 1000;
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

let resend = false;
let lastProblem = "";
let polls = 0;
let orgRepos: string[] = [];
let orgReposAt = 0;
const noRunners = new Set<string>();
let inventory: { repos: string[]; orgs: string[]; jobs: string[] } | undefined;

async function discoverInventory() {
  const account = await github.discover();
  const withRunners: string[] = [];
  let skipped = 0;
  // Quiet repositories can have idle self-hosted runners.
  for (const repo of account.repos) {
    const list = await github.runners({ repo: repo.full_name });
    if (list === null) skipped++;
    if (list?.length) withRunners.push(repo.full_name);
  }
  log(`Discovery: checked ${account.repos.length} repositories and found ${account.orgs.length} organisations; runner listings inaccessible for ${skipped} repositories`);
  return { repos: withRunners, orgs: account.orgs, jobs: account.repos.map(r => r.full_name) };
}

function problem(msg: string) {
  if (msg !== lastProblem) log(`⚠ ${msg}`);
  lastProblem = msg;
}

/** The repositories to watch: those named, and each organisation's pushed to in the last day. */
async function watched(): Promise<string[]> {
  if (automatic) {
    inventory ??= await discoverInventory();
    return inventory.jobs;
  }
  if (orgs.length && Date.now() - orgReposAt > 600_000) {
    const day = Date.now() - 86_400_000;
    const lists = await Promise.all(orgs.map((o) => github.orgRepos(o)));
    orgRepos = lists.flat().filter((r) => !r.archived && r.pushed_at && Date.parse(r.pushed_at) > day).map((r) => r.full_name);
    orgReposAt = Date.now();
  }
  return [...new Set([...repos, ...orgRepos])];
}

async function snapshot(): Promise<Snapshot> {
  const all = await watched();
  const jobs: RepoJob[] = [];
  async function readJobs(repo: string) {
    let runs;
    try {
      runs = await github.inProgressRuns(repo);
    } catch (err) {
      if (automatic && err instanceof GitHubError && [403, 404].includes(err.status) && github.limitedUntil <= Date.now()) return;
      throw err;
    }
    for (const run of runs) {
      for (const job of await github.jobs(repo, run.id)) jobs.push({ ...job, repo });
    }
  }
  for (let i = 0; i < all.length; i += 6) await Promise.all(all.slice(i, i + 6).map(readJobs));
  // Jobs we were watching that dropped out (their run finished): how did they end?
  const seen = new Set(jobs.map((j) => j.id));
  await Promise.all(mapper.tracked().filter((t) => !seen.has(t.id)).map(async (t) => {
    try {
      jobs.push({ ...(await github.job(t.repo, t.id)), repo: t.repo });
    } catch {
      // Gone or unreadable: the mapper treats it as finished.
    }
  }));
  // Self-hosted runners, where the token may list them.
  const scopes = [...(inventory?.orgs ?? orgs).map((org) => ({ org })), ...(inventory?.repos ?? repos).map((repo) => ({ repo }))];
  const runners = new Map<number, Runner>();
  await Promise.all(scopes.map(async (scope) => {
    const name = "org" in scope ? scope.org : scope.repo;
    const list = await github.runners(scope);
    if (!list) {
      if (!noRunners.has(name)) log(`Can't list self-hosted runners for ${name} (that needs an admin token); they'll appear when they take a job`);
      noRunners.add(name);
    }
    for (const r of list ?? []) runners.set(r.id, r);
  }));
  return { jobs, runners: [...runners.values()] };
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
    const events = mapper.update(s, Date.now() / 1000);
    if (args.once) {
      for (const e of events) console.log(JSON.stringify(e));
      process.exit(0);
    }
    for (const e of events) office.send(e);
    if (polls === 1 || (lastProblem && !lastProblem.startsWith("Office"))) {
      const n = (await watched()).length;
      const running = s.jobs.filter((j) => j.status === "in_progress").length;
      log(`GitHub: watching ${n} repo${n === 1 ? "" : "s"}; ${running} job${running === 1 ? "" : "s"} running, ${s.runners.length} self-hosted runner${s.runners.length === 1 ? "" : "s"}${github.remaining !== null ? ` (${github.remaining} API calls left this hour)` : ""}`);
      if (lastProblem && !lastProblem.startsWith("Office")) lastProblem = "";
    }
  } catch (err) {
    problem((err as Error).message);
    if (args.once) process.exit(1);
  }
}

log(`agent-office-github ${APP_VERSION}: ${automatic ? "discovering account runners" : [...repos, ...orgs.map((o) => `${o} (org)`)].join(", ")} → ${officeUrl} as "${args.source}"${token ? "" : " (no GitHub token: public repositories only, 60 calls an hour)"}`);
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
  for (const { id, gone } of mapper.present()) office.bye(id, gone);
  await office.flush();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
