/**
 * The UI files the client serves. This version reads ui/dist from disk (for
 * development); the packaged app swaps in an embedded copy at build time
 * (see scripts/package.mjs), so the binary needs no files beside it.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";

export interface Asset {
  type: string;
  body: Buffer;
}

export const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".map": "application/json",
};

const root = join(import.meta.dirname, "..", "ui", "dist");

export const embedded = false;

export function getAsset(path: string): Asset | null {
  const file = normalize(join(root, path));
  if (!file.startsWith(root) || !existsSync(file) || statSync(file).isDirectory()) return null;
  return { type: TYPES[extname(file)] ?? "application/octet-stream", body: readFileSync(file) };
}
