/** Percentage points contributed by each participant to a conversation. */
const modifiers = new Map<string, number>([
  ["Lazy", -5], ["Loud", -3], ["Quiet", -2], ["Friendly", 8], ["Patient", 5],
  ["Curious", 4], ["Playful", 5], ["Focused", -2], ["Dreamy", -3], ["Grumpy", -7],
  ["Coffee addict", 2], ["Tea, never coffee", 2], ["Professional napper", -4],
  ["Will talk to anyone", 7], ["Cat person", 3], ["Bookworm", 1],
  ["Daydreamer", -3], ["Makes lists of lists", 1], ["Perfectionist", -3],
  ["Hates meetings", -4], ["Suspicious of everything", -6], ["Always early", 2],
  ["Easily distracted", -5], ["Quietly competitive", -2],
]);

/** Shared by the simulation and the profile's preview. Unknown custom tags are neutral. */
export function conversationPercent(a: readonly string[], b: readonly string[]): number {
  const left = new Set(a);
  const right = new Set(b);
  let chance = 50;
  for (const tag of left) {
    chance += modifiers.get(tag) ?? 0;
    if (modifiers.has(tag) && right.has(tag)) chance += 6;
  }
  for (const tag of right) chance += modifiers.get(tag) ?? 0;
  if ((left.has("Loud") && right.has("Quiet")) || (left.has("Quiet") && right.has("Loud"))) chance -= 15;
  return Math.max(25, Math.min(75, chance));
}
