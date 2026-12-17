/**
 * Runtime state (XP, desk positions, the news feed) lives in a JSON file next
 * to office.yaml, so the YAML stays about *who* agents are, not their history.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import type { SavedState } from "./sim/office.ts";

export function loadState(path: string): SavedState | null {
  if (!existsSync(path)) return null;
  try {
    const data = JSON.parse(readFileSync(path, "utf8"));
    return data?.version === 1 ? (data as SavedState) : null;
  } catch {
    return null;
  }
}

export function saveState(path: string, state: SavedState): void {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(state));
  renameSync(tmp, path);
}
