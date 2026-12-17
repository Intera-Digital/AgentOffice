/**
 * Adds or removes this connector's hooks in a Claude Code settings file.
 * Only touches its own entries (recognised by URL); everything else in the
 * file is kept as it is.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

/** The hook events the connector listens to. */
export const EVENTS = [
  "SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "PostToolUseFailure",
  "PermissionRequest", "PermissionDenied", "Notification", "Stop", "StopFailure", "Interrupt",
  "SubagentStart", "SubagentStop", "PreCompact", "SessionEnd",
] as const;

export const hookUrl = (port: number) => `http://127.0.0.1:${port}/hook`;
export const userSettings = () => join(homedir(), ".claude", "settings.json");

interface Handler { type: string; url?: string; command?: string; [k: string]: unknown }
interface Group { matcher?: string; hooks: Handler[] }
type Settings = { hooks?: Record<string, Group[]>; [k: string]: unknown };

/** Marks our command hooks so uninstall can find them. */
const MARK = "x-agent-office: 1";

const ours = (h: Handler) =>
  (h.type === "http" && typeof h.url === "string" && /^http:\/\/127\.0\.0\.1:\d+\/hook$/.test(h.url)) ||
  (h.type === "command" && typeof h.command === "string" && h.command.includes(MARK));

/**
 * How Claude Code reaches the connector:
 *   curl  a command that posts the event and stays silent if the connector isn't running (default)
 *   http  Claude Code posts directly; simpler, but logs an error per event while the connector is off
 */
export type HookMode = "curl" | "http";
export const defaultMode = (): HookMode => (process.platform === "win32" ? "http" : "curl");

/** The hooks block on its own, e.g. for `claude --settings`. */
export function hooksFor(port: number, mode: HookMode = defaultMode()): Settings {
  const handler: Handler = mode === "http"
    ? { type: "http", url: hookUrl(port), timeout: 2 }
    : {
        type: "command",
        // Never fails and never prints, so Claude Code carries on exactly as before.
        command: `curl -s -m 1 -o /dev/null -H 'content-type: application/json' -H '${MARK}' --data-binary @- ${hookUrl(port)} || true`,
        timeout: 3,
      };
  const hooks: Record<string, Group[]> = {};
  for (const e of EVENTS) hooks[e] = [{ hooks: [{ ...handler }] }];
  return { hooks };
}

export function read(path: string): Settings {
  if (!existsSync(path)) return {};
  const text = readFileSync(path, "utf8");
  if (!text.trim()) return {};
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
    return parsed as Settings;
  } catch (err) {
    throw new Error(`${path} isn't valid JSON (${(err as Error).message}); not changing it`);
  }
}

/** Settings with our hooks removed (and any groups/events left empty by that). */
export function without(settings: Settings): Settings {
  const next: Settings = { ...settings };
  if (!settings.hooks) return next;
  const hooks: Record<string, Group[]> = {};
  for (const [event, groups] of Object.entries(settings.hooks)) {
    const kept = (Array.isArray(groups) ? groups : [])
      .map((g) => ({ ...g, hooks: (g.hooks ?? []).filter((h) => !ours(h)) }))
      .filter((g) => g.hooks.length);
    if (kept.length) hooks[event] = kept;
  }
  if (Object.keys(hooks).length) next.hooks = hooks;
  else delete next.hooks;
  return next;
}

/** Settings with our hooks added (replacing any older ones of ours, e.g. on another port). */
export function withHooks(settings: Settings, port: number, mode: HookMode = defaultMode()): Settings {
  const next = without(settings);
  const hooks = { ...(next.hooks ?? {}) };
  for (const [event, groups] of Object.entries(hooksFor(port, mode).hooks!)) hooks[event] = [...(hooks[event] ?? []), ...groups];
  return { ...next, hooks };
}

/** Writes atomically, keeping a one-time backup of the original next to it. */
export function write(path: string, settings: Settings): string | null {
  mkdirSync(dirname(path), { recursive: true });
  let backup: string | null = null;
  if (existsSync(path)) {
    backup = `${path}.before-agent-office`;
    if (!existsSync(backup)) copyFileSync(path, backup);
    else backup = null;
  }
  const tmp = `${path}.agent-office-tmp`;
  writeFileSync(tmp, JSON.stringify(settings, null, 2) + "\n");
  renameSync(tmp, path);
  return backup;
}
