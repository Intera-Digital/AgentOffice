/**
 * The parts of the Paperclip REST API this connector reads. Read-only: it
 * never changes anything in Paperclip. Field lists are trimmed to what we use;
 * see paperclipai/paperclip packages/shared/src/types for the full shapes.
 */

export type AgentStatus = "active" | "paused" | "idle" | "running" | "error" | "pending_approval" | "terminated";
export type IssueStatus = "backlog" | "todo" | "in_progress" | "in_review" | "done" | "blocked" | "cancelled";

export interface Company {
  id: string;
  name: string;
  issuePrefix: string;
  status: string;
}

export interface Agent {
  id: string;
  companyId: string;
  name: string;
  urlKey: string;
  role: string;
  title: string | null;
  status: AgentStatus;
  reportsTo: string | null;
  budgetMonthlyCents: number;
  spentMonthlyCents: number;
  pauseReason: string | null;
  errorReason?: string | null;
}

export interface Issue {
  id: string;
  companyId: string;
  identifier: string | null;
  title: string;
  status: IssueStatus;
  assigneeAgentId: string | null;
  updatedAt: string;
}

export interface Approval {
  id: string;
  companyId: string;
  type: string;
  requestedByAgentId: string | null;
  status: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

/** Statuses of issues someone is (or will be) working on. */
export const OPEN_STATUSES: IssueStatus[] = ["todo", "in_progress", "in_review", "blocked"];

export class PaperclipError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export class PaperclipClient {
  /** e.g. http://localhost:3100 (the UI); the API is under /api. */
  readonly base: string;
  readonly key: string | undefined;

  constructor(base: string, key?: string) {
    let b = base.trim().replace(/\/+$/, "").replace(/\/api$/, "");
    if (!/^https?:\/\//.test(b)) b = `http://${b}`;
    this.base = b;
    this.key = key;
  }

  async get<T>(path: string, query: Record<string, string | undefined> = {}): Promise<T> {
    const url = new URL(`${this.base}/api${path}`);
    for (const [k, v] of Object.entries(query)) if (v !== undefined) url.searchParams.set(k, v);
    let res: Response;
    try {
      res = await fetch(url, {
        headers: { accept: "application/json", ...(this.key ? { authorization: `Bearer ${this.key}` } : {}) },
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      const code = ((err as Error).cause as { code?: string } | undefined)?.code ?? (err as Error).name;
      throw new PaperclipError(`Can't reach Paperclip at ${this.base} (${code})`, 0);
    }
    if (!res.ok) {
      let detail = "";
      try {
        detail = ((await res.json()) as { error?: string }).error ?? "";
      } catch {
        /* not JSON */
      }
      const hint = res.status === 401 ? " (set --key to a Paperclip board API key)" : res.status === 403 ? " (the key can't read this)" : "";
      throw new PaperclipError(`Paperclip ${res.status} for ${url.pathname}${detail ? `: ${detail}` : ""}${hint}`, res.status);
    }
    return (await res.json()) as T;
  }

  companies() {
    return this.get<Company[]>("/companies");
  }
  agents(companyId: string) {
    return this.get<Agent[]>(`/companies/${companyId}/agents`);
  }
  /** Open issues, or every issue changed after `updatedSince` (any status). */
  issues(companyId: string, updatedSince?: string) {
    return this.get<Issue[]>(`/companies/${companyId}/issues`, updatedSince ? { updatedSince } : { status: OPEN_STATUSES.join(",") });
  }
  pendingApprovals(companyId: string) {
    return this.get<Approval[]>(`/companies/${companyId}/approvals`, { status: "pending" });
  }
}
