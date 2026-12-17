/**
 * Tiny client for sending agent events to an Agent Office server.
 *
 *   const office = new OfficeConnector({ url: "http://localhost:4300", source: "my-tool" });
 *   office.hello("a1", { name: "Ada", role: "Reviewer" });
 *   office.status("a1", "working", { task: { id: "42", title: "Review PR" } });
 *   office.start();             // flushes batches and sends heartbeats
 *
 * Events are batched and sent every `flushMs`. If the server is unreachable
 * the batch is kept (up to `maxQueue` events) and retried.
 */
import { PROTOCOL_VERSION } from "@agent-office/protocol";
import type {
  AgentState,
  AskRef,
  ConnectorEvent,
  EventBatch,
  EventBatchResult,
  HelloEvent,
  StatusEvent,
  TaskRef,
} from "@agent-office/protocol";

export type * from "@agent-office/protocol";
export { APP_VERSION, PROTOCOL_VERSION } from "@agent-office/protocol";

export interface ConnectorOptions {
  /** Server base URL, e.g. http://localhost:4300 */
  url: string;
  /** Stable name for this connector; agent ids are scoped to it. */
  source: string;
  /** Bearer token, if the server requires one. */
  token?: string;
  flushMs?: number;
  /** How often to send the roster so agents stay present. */
  heartbeatMs?: number;
  maxQueue?: number;
  onError?: (err: Error) => void;
  /** Called when the server is reachable again after an error. */
  onReconnect?: () => void;
}

type StatusExtra = Omit<StatusEvent, "type" | "agent" | "state">;

export class OfficeConnector {
  readonly options: Required<Omit<ConnectorOptions, "token" | "onError" | "onReconnect">> & Pick<ConnectorOptions, "token" | "onError" | "onReconnect">;
  private queue: ConnectorEvent[] = [];
  private roster = new Set<string>();
  private timers: ReturnType<typeof setInterval>[] = [];
  private sending = false;
  private rosterDirty = true;
  private lastFailure = "";

  constructor(options: ConnectorOptions) {
    this.options = { flushMs: 500, heartbeatMs: 15_000, maxQueue: 5_000, ...options, url: options.url.replace(/\/+$/, "") };
  }

  /** Begin periodic flushing and heartbeats. */
  start(): this {
    this.stop();
    this.timers.push(setInterval(() => void this.flush(), this.options.flushMs));
    this.timers.push(setInterval(() => { this.rosterDirty = true; void this.flush(); }, this.options.heartbeatMs));
    return this;
  }

  /** Stop timers. Call `flush()` afterwards to send anything left. */
  stop(): void {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
  }

  send(event: ConnectorEvent): void {
    if (event.type === "agent.bye") this.roster.delete(event.agent);
    else this.roster.add(event.agent);
    this.rosterDirty = true;
    this.queue.push(event);
    if (this.queue.length > this.options.maxQueue) this.queue.splice(0, this.queue.length - this.options.maxQueue);
  }

  hello(agent: string, details: Omit<HelloEvent, "type" | "agent"> = {}): void {
    this.send({ type: "agent.hello", agent, ...details });
  }

  status(agent: string, state: AgentState, extra: StatusExtra = {}): void {
    this.send({ type: "agent.status", agent, state, ...extra });
  }

  working(agent: string, task?: TaskRef, extra: Omit<StatusExtra, "task"> = {}): void {
    this.status(agent, "working", { task, ...extra });
  }

  idle(agent: string): void {
    this.status(agent, "idle");
  }

  waiting(agent: string, ask: AskRef): void {
    this.status(agent, "waiting", { ask });
  }

  failed(agent: string, error: string, task?: TaskRef): void {
    this.status(agent, "failed", { error, task });
  }

  say(agent: string, text: string): void {
    this.send({ type: "agent.say", agent, text });
  }

  done(agent: string, task: TaskRef): void {
    this.send({ type: "task.done", agent, task });
  }

  handoff(agent: string, to: string, task: TaskRef): void {
    this.send({ type: "task.handoff", agent, to, task });
  }

  /** The agent leaves. Their desk is kept for them, unless they're `gone` for good. */
  bye(agent: string, gone = false): void {
    this.send({ type: "agent.bye", agent, ...(gone ? { gone: true } : {}) });
  }

  /** Send queued events now. Resolves false if the server could not be reached. */
  async flush(): Promise<boolean> {
    if (this.sending || (!this.queue.length && !this.rosterDirty)) return true;
    this.sending = true;
    const events = this.queue.splice(0, 500);
    const batch: EventBatch = { protocol: PROTOCOL_VERSION, source: this.options.source, events, present: [...this.roster] };
    try {
      const res = await fetch(`${this.options.url}/api/v1/events`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "user-agent": `agent-office-connector/${this.options.source}`,
          ...(this.options.token ? { authorization: `Bearer ${this.options.token}` } : {}),
        },
        body: JSON.stringify(batch),
        signal: AbortSignal.timeout(10_000),
      });
      const body = (await res.json().catch(() => ({}))) as Partial<EventBatchResult>;
      if (res.status === 401 || res.status === 403) throw new Error(`Server refused the token (${res.status})`);
      if (!res.ok && res.status !== 400) throw new Error(`Server answered ${res.status}`);
      if (body.errors?.length) this.options.onError?.(new Error(`Server rejected events: ${body.errors.join("; ")}`));
      this.rosterDirty = false;
      if (this.lastFailure) this.options.onReconnect?.();
      this.lastFailure = "";
      return true;
    } catch (err) {
      this.queue.unshift(...events);
      let e = err instanceof Error ? err : new Error(String(err));
      const code = (e.cause as { code?: string } | undefined)?.code;
      if (e.message === "fetch failed" || e.name === "TimeoutError") {
        e = new Error(`Can't reach ${this.options.url} (${code ?? e.name}); will keep retrying`);
      }
      if (e.message !== this.lastFailure) this.options.onError?.(e);
      this.lastFailure = e.message;
      return false;
    } finally {
      this.sending = false;
    }
  }
}
