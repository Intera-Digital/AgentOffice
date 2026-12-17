/**
 * Turns what GitHub Actions is doing into Agent Office events. Pure and
 * synchronous: no I/O, so it can be tested on its own.
 *
 * Each runner is an agent:
 *
 *   GitHub Actions                             Office
 *   self-hosted runner, online                 in the office, idle ("Waiting for a job")
 *   self-hosted runner, offline                leaves (desk kept)
 *   self-hosted runner with no jobs a while    leaves (desk kept), if we can't see it's online
 *   single-use runner (GitHub-hosted, or a     arrives for its job, then leaves for good
 *   larger/autoscaled one) picks up a job      (a temporary agent: not in office.yaml)
 *   job running                                working: task = workflow · job,
 *                                              tool = the step it's on
 *   job succeeded                              task done (XP, feed), then idle
 *   job failed / timed out                     failed, with the step that failed
 *   job cancelled / skipped                    idle
 */
import type { ConnectorEvent, HelloEvent, StatusEvent, TaskRef } from "@agent-office/connector-sdk";
import type { Job, Runner } from "./github.ts";

export interface RepoJob extends Job {
  repo: string;
}

export interface Snapshot {
  /** Jobs in progress, and jobs we were tracking that have since finished. */
  jobs: RepoJob[];
  /** Self-hosted runners we could list (it needs an admin token); others show up when they take a job. */
  runners: Runner[];
}

export interface MapperOptions {
  /** Seconds a runner with no job stays before going home. */
  linger: number;
  /** Seconds a single-use runner stays after its job (if it failed: `linger`, so you see it). */
  after: number;
}

interface Tracked {
  agent: string;
  repo: string;
  task: TaskRef;
}

const HOSTED_GROUP = "GitHub Actions";

/** Names for runners, so the office has people rather than ids. */
const NAMES = [
  "Abe", "Ada", "Alba", "Alfie", "Amos", "Anya", "Arlo", "Asha", "Ava", "Axel", "Bram", "Bree", "Bruno", "Cass", "Cora", "Cy",
  "Dara", "Del", "Dina", "Ed", "Effie", "Elio", "Emi", "Enzo", "Eva", "Fern", "Flo", "Fox", "Gil", "Gwen", "Hal", "Hugo",
  "Ida", "Ike", "Isla", "Ivo", "Jade", "Jax", "Joss", "Jun", "Kaz", "Keira", "Kofi", "Lark", "Lev", "Lila", "Luca", "Lux",
  "Mabel", "Mags", "Marlo", "Max", "Mira", "Nico", "Nina", "Noa", "Odin", "Olga", "Omar", "Opal", "Orla", "Pax", "Pearl", "Pim",
  "Raf", "Ravi", "Reza", "Rhea", "Rio", "Rory", "Ruby", "Sage", "Sana", "Saul", "Seb", "Sia", "Sid", "Tess", "Tilda", "Tobi",
  "Tove", "Ula", "Uri", "Vada", "Val", "Vera", "Wade", "Willa", "Xan", "Yemi", "Yuri", "Zara", "Zia", "Zoe", "Zuzu", "Bix",
];

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

/** Ran on GitHub's own machines rather than a self-hosted runner. */
export const isHosted = (job: Job) =>
  job.runner_group_name === HOSTED_GROUP || /^GitHub Actions \d+$/.test(job.runner_name ?? "") || !job.runner_id;

/** A runner made for one job and thrown away (larger runners, autoscaled ones): its name ends in a long number or hash. */
export const isThrowaway = (name: string) => /[-_. ](\d{5,}|[0-9a-f]{8,})$/i.test(name);

export class ActionsMapper {
  readonly options: MapperOptions;
  /** Last hello and status sent per agent, to send only changes. */
  readonly hellos = new Map<string, string>();
  readonly statuses = new Map<string, string>();
  /** Jobs running now, by job id. */
  private readonly running = new Map<number, Tracked>();
  /** When each agent last finished something (or arrived). */
  private readonly lastBusy = new Map<string, number>();
  /** Single-use runners in the office, and when they leave (Infinity while their job runs). */
  private readonly singleUse = new Map<string, number>();
  /** Self-hosted runners we can see online. */
  private readonly online = new Set<string>();
  /** The name given to each agent in the office, all different. */
  private readonly names = new Map<string, string>();

  constructor(options: Partial<MapperOptions> = {}) {
    this.options = { linger: options.linger ?? 600, after: options.after ?? 20 };
  }

  /** Jobs still running at the last poll: fetch any that drop out of the in-progress runs, to learn how they ended. */
  tracked(): Array<{ repo: string; id: number }> {
    return [...this.running].map(([id, t]) => ({ repo: t.repo, id }));
  }

  /** Agents in the office now, and whether each is a single-use runner (gone for good when it leaves). */
  present(): Array<{ id: string; gone: boolean }> {
    return [...this.hellos.keys()].map((id) => ({ id, gone: this.singleUse.has(id) }));
  }

  update(s: Snapshot, now: number): ConnectorEvent[] {
    const out: ConnectorEvent[] = [];

    // Self-hosted runners we can list: online ones are in, offline ones go home.
    const listed = new Map(s.runners.map((r) => [`runner-${r.id}`, r]));
    for (const [id, r] of listed) {
      if (r.status === "online") {
        if (!this.online.has(id)) this.lastBusy.set(id, now);
        this.online.add(id);
        this.hello(out, { type: "agent.hello", agent: id, ...this.selfHosted(r.name, r.os) });
      } else this.online.delete(id);
    }
    for (const id of [...this.online]) if (!listed.has(id)) this.online.delete(id);

    // Jobs: the runner that picked one up works on it.
    const seen = new Set<number>();
    for (const job of s.jobs) {
      seen.add(job.id);
      const tracked = this.running.get(job.id);
      if (job.status === "in_progress" && job.runner_name) {
        const agent = tracked?.agent ?? `runner-${job.runner_id || job.runner_name.replace(/[^\w.-]+/g, "-")}`;
        const task: TaskRef = { id: String(job.id), title: clip(`${job.workflow_name ? job.workflow_name + " · " : ""}${job.name}`, 90), ...(job.html_url ? { url: job.html_url } : {}) };
        this.running.set(job.id, { agent, repo: job.repo, task });
        const runner = listed.get(agent);
        const once = !runner && (isHosted(job) || isThrowaway(job.runner_name));
        if (once) this.singleUse.set(agent, Infinity);
        const about = runner ? this.selfHosted(runner.name, runner.os) : once ? this.oneOff(job) : this.selfHosted(job.runner_name, osOf(job.labels));
        this.hello(out, { type: "agent.hello", agent, ...about, ...(once ? { temporary: true } : {}) });
        const step = job.steps?.find((st) => st.status === "in_progress");
        this.status(out, {
          type: "agent.status", agent, state: "working", task,
          ...(step ? { tool: clip(step.name, 40) } : {}),
          activity: clip(`${job.repo.split("/")[1]}${job.head_branch ? ` · ${job.head_branch}` : ""}`, 60),
        });
        this.lastBusy.set(agent, now);
      } else if (job.status === "completed" && tracked) {
        this.finish(out, job, tracked, now);
      }
    }
    // Tracked jobs we heard nothing more about: they ended, we don't know how.
    for (const [id, t] of [...this.running]) {
      if (seen.has(id)) continue;
      this.running.delete(id);
      this.ended(t.agent, now, false);
      this.status(out, { type: "agent.status", agent: t.agent, state: "idle", activity: "Finished" });
    }

    // Idle self-hosted runners wait for work. Single-use runners leave once
    // their job's over; others with nothing to do for a while go home too.
    const busy = new Set([...this.running.values()].map((t) => t.agent));
    for (const id of this.online) if (!busy.has(id) && !this.statuses.has(id)) this.status(out, { type: "agent.status", agent: id, state: "idle", activity: "Waiting for a job" });
    for (const id of [...this.hellos.keys()]) {
      if (busy.has(id) || this.online.has(id)) continue;
      const leaveAt = this.singleUse.get(id);
      const due = leaveAt !== undefined ? now >= leaveAt : listed.get(id)?.status === "offline" || now - (this.lastBusy.get(id) ?? now) >= this.options.linger;
      if (!due) continue;
      out.push({ type: "agent.bye", agent: id, ...(leaveAt !== undefined ? { gone: true } : {}) });
      this.hellos.delete(id);
      this.statuses.delete(id);
      this.lastBusy.delete(id);
      this.singleUse.delete(id);
      this.names.delete(id);
    }
    return out;
  }

  /** A job's over: a single-use runner heads off soon (later if it failed, so you see it). */
  private ended(agent: string, now: number, failed: boolean): void {
    this.lastBusy.set(agent, now);
    if (this.singleUse.has(agent)) this.singleUse.set(agent, now + (failed ? this.options.linger : this.options.after));
  }

  private finish(out: ConnectorEvent[], job: RepoJob, t: Tracked, now: number): void {
    this.running.delete(job.id);
    const failed = job.conclusion === "failure" || job.conclusion === "timed_out";
    this.ended(t.agent, now, failed);
    if (job.conclusion === "success") {
      out.push({ type: "task.done", agent: t.agent, task: t.task });
      this.status(out, { type: "agent.status", agent: t.agent, state: "idle", activity: clip(`Passed: ${t.task.title}`, 60) });
    } else if (failed) {
      const step = job.steps?.find((st) => st.conclusion === "failure" || st.conclusion === "timed_out");
      const why = job.conclusion === "timed_out" ? "Timed out" : "Failed";
      this.status(out, { type: "agent.status", agent: t.agent, state: "failed", task: t.task, error: step ? `${why} at “${clip(step.name, 60)}”` : why });
    } else {
      this.status(out, { type: "agent.status", agent: t.agent, state: "idle", activity: clip(`${job.conclusion === "cancelled" ? "Cancelled" : "Stopped"}: ${t.task.title}`, 60) });
    }
  }

  private selfHosted(name: string, os: string | null): Omit<HelloEvent, "type" | "agent"> {
    return { role: clip(`Self-hosted runner ${name}${os ? ` · ${os}` : ""}`, 60), team: "Self-hosted runners", persona: "ops" };
  }

  /** A runner made for this one job: GitHub-hosted, or a larger/autoscaled one. */
  private oneOff(job: RepoJob): Omit<HelloEvent, "type" | "agent"> {
    const hosted = isHosted(job);
    const kind = hosted ? "GitHub-hosted runner" : `Runner · ${job.runner_group_name ?? "single-use"}`;
    return {
      role: clip(`${kind}${job.labels[0] ? ` · ${job.labels[0]}` : ""}`, 60),
      team: hosted ? job.repo.split("/")[1] : clip(job.runner_group_name ?? "Runners", 40),
      persona: "ops",
      url: `https://github.com/${job.repo}/actions`,
    };
  }

  /** A person's name for an agent: picked from its id, and nobody else's in the office. */
  nameFor(agent: string): string {
    const had = this.names.get(agent);
    if (had) return had;
    let h = 0;
    for (const ch of agent) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    const taken = new Set(this.names.values());
    let name = "";
    for (let i = 0; i < NAMES.length * 4 && !name; i++) {
      const pick = NAMES[(h + i) % NAMES.length] + (i >= NAMES.length ? ` ${Math.floor(i / NAMES.length) + 1}` : "");
      if (!taken.has(pick)) name = pick;
    }
    this.names.set(agent, name || agent);
    return this.names.get(agent)!;
  }

  private hello(out: ConnectorEvent[], e: HelloEvent): void {
    e = { ...e, name: this.nameFor(e.agent) };
    const key = JSON.stringify(e);
    if (this.hellos.get(e.agent) === key) return;
    this.hellos.set(e.agent, key);
    out.push(e);
  }

  private status(out: ConnectorEvent[], e: StatusEvent): void {
    const key = JSON.stringify(e);
    if (this.statuses.get(e.agent) === key) return;
    this.statuses.set(e.agent, key);
    out.push(e);
  }
}

/** The runner's OS, from labels like "ubuntu-latest" or "self-hosted, Linux, X64". */
function osOf(labels: string[]): string | null {
  const l = labels.map((x) => x.toLowerCase());
  if (l.some((x) => x.includes("linux") || x.includes("ubuntu"))) return "Linux";
  if (l.some((x) => x.includes("mac"))) return "macOS";
  if (l.some((x) => x.includes("windows"))) return "Windows";
  return null;
}
