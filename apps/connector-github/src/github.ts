/**
 * The parts of GitHub's REST API this connector reads: workflow runs, their
 * jobs, and self-hosted runners. Read-only. Requests are conditional (ETag),
 * so polls where nothing changed don't count against the rate limit.
 */

export interface Step {
  name: string;
  number: number;
  status: "queued" | "in_progress" | "completed" | string;
  conclusion: string | null;
}

export interface Job {
  id: number;
  run_id: number;
  name: string;
  workflow_name?: string | null;
  head_branch?: string | null;
  status: "queued" | "in_progress" | "completed" | "waiting" | "requested" | "pending" | string;
  conclusion: "success" | "failure" | "cancelled" | "skipped" | "timed_out" | "action_required" | "neutral" | "stale" | null | string;
  html_url: string | null;
  runner_id: number | null;
  runner_name: string | null;
  runner_group_name: string | null;
  labels: string[];
  steps?: Step[];
}

export interface Run {
  id: number;
  name?: string | null;
  status: string;
  html_url: string;
}

export interface Runner {
  id: number;
  name: string;
  os: string;
  status: "online" | "offline" | string;
  busy: boolean;
  labels: Array<{ name: string }>;
}

export interface Repo {
  full_name: string;
  archived: boolean;
  pushed_at: string | null;
}

export class GitHubError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export class GitHubClient {
  readonly api: string;
  private readonly token: string | undefined;
  /** Last answer per URL, for conditional requests. */
  private readonly cache = new Map<string, { etag: string; body: unknown }>();
  /** When the rate limit resets, if we've run out (epoch ms). */
  limitedUntil = 0;
  remaining: number | null = null;

  constructor(token?: string, api = "https://api.github.com") {
    this.token = token;
    this.api = api.replace(/\/+$/, "");
  }

  async get<T>(path: string, query: Record<string, string | number | undefined> = {}): Promise<T> {
    if (Date.now() < this.limitedUntil) {
      throw new GitHubError(`GitHub rate limit used up; waiting until ${new Date(this.limitedUntil).toLocaleTimeString()}`, 429);
    }
    const url = new URL(`${this.api}${path}`);
    for (const [k, v] of Object.entries(query)) if (v !== undefined) url.searchParams.set(k, String(v));
    const key = url.toString();
    const cached = this.cache.get(key);
    let res: Response;
    try {
      res = await fetch(url, {
        headers: {
          accept: "application/vnd.github+json",
          "x-github-api-version": "2022-11-28",
          "user-agent": "agent-office-github",
          ...(this.token ? { authorization: `Bearer ${this.token}` } : {}),
          ...(cached ? { "if-none-match": cached.etag } : {}),
        },
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      throw new GitHubError(`Can't reach GitHub: ${(err as Error).message}`, 0);
    }
    const left = res.headers.get("x-ratelimit-remaining");
    if (left !== null) this.remaining = Number(left);
    if (res.status === 304 && cached) return cached.body as T;
    if ((res.status === 403 || res.status === 429) && (left === "0" || res.headers.get("retry-after"))) {
      const reset = Number(res.headers.get("x-ratelimit-reset")) * 1000;
      const retry = Number(res.headers.get("retry-after")) * 1000;
      this.limitedUntil = retry ? Date.now() + retry : reset || Date.now() + 60_000;
      throw new GitHubError(`GitHub rate limit used up; waiting until ${new Date(this.limitedUntil).toLocaleTimeString()}`, res.status);
    }
    if (!res.ok) {
      const detail = await res.json().then((b: { message?: string }) => b.message, () => "");
      const hint = res.status === 401 ? " (check the token)" : res.status === 404 ? " (no such repository, or the token can't see it)" : "";
      throw new GitHubError(`GitHub ${res.status} for ${path}${detail ? `: ${detail}` : ""}${hint}`, res.status);
    }
    const body = await res.json();
    const etag = res.headers.get("etag");
    if (etag) this.cache.set(key, { etag, body });
    if (this.cache.size > 2000) this.cache.delete(this.cache.keys().next().value!);
    return body as T;
  }

  async inProgressRuns(repo: string): Promise<Run[]> {
    const body = await this.get<{ workflow_runs: Run[] }>(`/repos/${repo}/actions/runs`, { status: "in_progress", per_page: 50 });
    return body.workflow_runs;
  }

  async jobs(repo: string, runId: number): Promise<Job[]> {
    const body = await this.get<{ jobs: Job[] }>(`/repos/${repo}/actions/runs/${runId}/jobs`, { filter: "latest", per_page: 100 });
    return body.jobs;
  }

  job(repo: string, jobId: number): Promise<Job> {
    return this.get<Job>(`/repos/${repo}/actions/jobs/${jobId}`);
  }

  private async pages<T>(load: (page: number) => Promise<T[]>): Promise<T[]> {
    const all: T[] = [];
    for (let page = 1; ; page++) {
      const items = await load(page);
      all.push(...items);
      if (items.length < 100) return all;
    }
  }

  async discover(): Promise<{ orgs: string[]; repos: Repo[] }> {
    const memberships = await this.pages(page => this.get<Array<{ login: string }>>("/user/orgs", { per_page: 100, page }));
    const repos = await this.pages(page => this.get<Array<Repo & { owner: { login: string; type: string } }>>("/user/repos", { per_page: 100, page }));
    const orgs = new Set(memberships.map(o => o.login));
    for (const repo of repos) if (repo.owner.type === "Organization") orgs.add(repo.owner.login);
    return { orgs: [...orgs], repos: repos.filter(r => !r.archived) };
  }

  /** Self-hosted runners; null when the token may not see them (it needs admin rights). */
  async runners(scope: { repo: string } | { org: string }): Promise<Runner[] | null> {
    const path = "repo" in scope ? `/repos/${scope.repo}/actions/runners` : `/orgs/${scope.org}/actions/runners`;
    try {
      return await this.pages(async page => (await this.get<{ runners: Runner[] }>(path, { per_page: 100, page })).runners);
    } catch (err) {
      if (!this.limitedUntil || Date.now() >= this.limitedUntil) {
        if (err instanceof GitHubError && (err.status === 403 || err.status === 404)) return null;
      }
      throw err;
    }
  }

  /** An organisation's repositories, most recently pushed first. */
  async orgRepos(org: string): Promise<Repo[]> {
    return this.get<Repo[]>(`/orgs/${org}/repos`, { sort: "pushed", per_page: 100 });
  }
}
