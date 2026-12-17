/**
 * Personality traits steer what an agent does when it has nothing to do
 * (where it wanders) and what it mutters while working.
 */

/** Places an idle agent may choose to go. Weights are relative. */
export type Activity = "desk" | "coffee" | "window" | "chat" | "read" | "board" | "cat" | "nap" | "cooler";

export const ACTIVITIES: readonly Activity[] = ["desk", "coffee", "window", "chat", "read", "board", "cat", "nap", "cooler"];

export interface Trait {
  likes: Partial<Record<Activity, number>>;
  lines: string[];
}

export const TRAITS: Readonly<Record<string, Trait>> = {
  "Coffee addict": { likes: { coffee: 7 }, lines: ["One more coffee.", "This is my third. Today."] },
  "Tea, never coffee": { likes: { coffee: 3, window: 1 }, lines: ["Who moved the kettle?"] },
  "Professional napper": { likes: { nap: 6 }, lines: ["Just resting my eyes.", "Five minutes."] },
  "Will talk to anyone": { likes: { chat: 5, cooler: 4 }, lines: ["Have you got a second?", "So anyway."] },
  "Cat person": { likes: { cat: 6 }, lines: ["Who’s a good cat?"] },
  Bookworm: { likes: { read: 6 }, lines: ["There’s a chapter on this."] },
  Daydreamer: { likes: { window: 6 }, lines: ["Is that a kestrel?", "What was I doing?"] },
  "Makes lists of lists": { likes: { board: 6 }, lines: ["Adding that to the list.", "Two things. No, three."] },
  Perfectionist: { likes: { desk: 4, board: 1 }, lines: ["It works, but I hate it.", "Nearly. Not quite."] },
  "Hates meetings": { likes: { desk: 5 }, lines: ["This could be a ticket."] },
  "Suspicious of everything": { likes: { window: 2, board: 2 }, lines: ["Too quiet. Something broke.", "Passed. Suspicious."] },
  "Always early": { likes: { coffee: 2, desk: 2 }, lines: ["Already done.", "I started that yesterday."] },
  "Easily distracted": { likes: { cat: 2, chat: 2, window: 2, cooler: 1 }, lines: ["Ooh, what’s that?"] },
  "Quietly competitive": { likes: { board: 3, desk: 2 }, lines: ["Not that anyone’s counting."] },
};


const BASE_LIKES: Record<Activity, number> = { desk: 2, coffee: 1, window: 1, chat: 0.8, read: 0.5, board: 0.5, cat: 0.4, nap: 0.3, cooler: 1 };

/** What the office manager says. */
export const MANAGER_LINES = ["Who keeps taking the stapler?", "Lovely day for it.", "Parcels by noon, apparently.", "Has anyone fed the cat?", "Meeting rooms are free after three."];

/** Combine traits and explicit overrides into activity weights. */
export function likesFor(traits: string[], overrides: Partial<Record<Activity, number>> = {}): Record<Activity, number> {
  const likes = { ...BASE_LIKES };
  for (const name of traits) for (const [k, v] of Object.entries(TRAITS[name]?.likes ?? {})) likes[k as Activity] += v;
  for (const [k, v] of Object.entries(overrides)) if (k in likes && typeof v === "number" && v >= 0) likes[k as Activity] = v;
  return likes;
}

/** Personality lines that join the persona's chat. Custom lines replace them (and the persona's lines too). */
export function linesFor(traits: string[], custom?: string[]): string[] {
  if (custom?.length) return custom.map(String);
  return traits.flatMap((t) => TRAITS[t]?.lines ?? []);
}
