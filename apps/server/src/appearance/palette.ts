/**
 * Named colours an agent's look can use in office.yaml. Each entry is a
 * [main, shade] pair. Any "#rrggbb" value is accepted too; its shade is
 * derived automatically.
 */
import type { HairStyle } from "@agent-office/protocol";

type Pair = readonly [string, string];

/** Skin tones, numbered 1 (lightest) to 6. */
export const SKIN: readonly Pair[] = [
  ["#f4cba6", "#dba880"],
  ["#e8b48c", "#cf9570"],
  ["#c98d63", "#aa704a"],
  ["#a86f48", "#8a5638"],
  ["#8a5638", "#6f422a"],
  ["#6b4230", "#533122"],
];

export const HAIR: Readonly<Record<string, Pair>> = {
  black: ["#2a1d1c", "#1b1212"],
  plum: ["#332a45", "#231c31"],
  brown: ["#6b3a2a", "#4f281d"],
  auburn: ["#9a5a30", "#784321"],
  ginger: ["#e08a2e", "#b9671b"],
  blonde: ["#e9c46a", "#c79d43"],
  grey: ["#a9a3a0", "#86807e"],
  red: ["#b5483a", "#8d3228"],
};

/** Used for shirts and hats. */
export const CLOTHES: Readonly<Record<string, Pair>> = {
  red: ["#c4452d", "#9b3120"],
  teal: ["#3c7d6e", "#2b5f54"],
  yellow: ["#f0c24a", "#cc9b2b"],
  purple: ["#8c6bb1", "#6c4f8f"],
  blue: ["#3f78a8", "#2d5a81"],
  orange: ["#e08f55", "#b96c36"],
  green: ["#63994f", "#497539"],
  pink: ["#d9738a", "#b3546a"],
  cream: ["#f3e3c2", "#cfb98f"],
  charcoal: ["#4a4652", "#34313b"],
};

export const PANTS: Readonly<Record<string, string>> = {
  navy: "#39405c",
  plum: "#4a3b4f",
  charcoal: "#3a3234",
  denim: "#3f6488",
  brown: "#5b4a3c",
};

export const HAIR_STYLES: readonly HairStyle[] = ["bun", "beanie", "fluff", "bob", "short", "long", "cap", "mohawk", "bald"];

const HEX = /^#[0-9a-f]{6}$/i;

export function isHex(value: unknown): value is string {
  return typeof value === "string" && HEX.test(value);
}

/** Darken a hex colour for the shaded side of clothes and hair. */
export function shade(hex: string, amount = 0.22): string {
  const n = parseInt(hex.slice(1), 16);
  const c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.round(v * (1 - amount)));
  return "#" + c.map((v) => v.toString(16).padStart(2, "0")).join("");
}

/** Resolve a palette name or hex into a [main, shade] pair, or null if unknown. */
export function resolvePair(table: Readonly<Record<string, Pair>>, value: unknown): Pair | null {
  if (isHex(value)) return [value, shade(value)];
  if (typeof value === "string" && table[value.toLowerCase()]) return table[value.toLowerCase()];
  return null;
}
