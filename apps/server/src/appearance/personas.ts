/**
 * Personas: what kind of worker an agent is, which sets what they say around
 * the office and the little pictures (emotes) that pop up over their heads.
 *
 * Connectors rarely send short, readable lines of their own, so the office
 * makes up its chatter. A persona keeps that chatter on brand: a writer talks
 * about drafts and headlines, not linting; a tester finds bugs; an analyst has
 * charts.
 *
 * Every agent has one. It's picked from the agent's role when the agent is
 * first registered (and written to office.yaml), or named by the connector,
 * or set by hand. office.yaml can change the built-in personas and add more.
 */
import type { Icon } from "@agent-office/protocol";

/** Icons a persona may use as emotes. */
export const EMOTES = [
  "idea", "code", "gear", "pen", "book", "chart", "clipboard", "bug", "flask", "palette", "search", "note", "cup", "heart", "star",
] as const satisfies readonly Icon[];
export type Emote = (typeof EMOTES)[number];

export interface Persona {
  id: string;
  /** Shown on the agent's card. */
  label: string;
  /** Said now and then while working. */
  work: string[];
  /** Said when chatting, at the cooler or someone's desk. Trait lines join in. */
  chat: string[];
  /** Said on finishing a task. */
  done: string[];
  /** Said when stuck and asking for help. */
  stuck: string[];
  /** Pop up over their head while they work. */
  emotes: Emote[];
  /** Roles that get this persona when none is given. */
  match?: RegExp;
}

/** Built in, in matching order: the first whose `match` fits the role wins. */
export const BUILTIN_PERSONAS: readonly Persona[] = [
  {
    id: "lead",
    label: "Lead",
    match: /\b(lead|manager|head|director|chief|ceo|cto|coo|cmo|vp|founder|owner|pm|planner|plan)\b/i,
    work: ["Let’s align on this.", "Updating the roadmap.", "Who owns this?", "Moving that to next sprint.", "Quick sync?", "Unblocking the team.", "Writing the weekly update."],
    chat: ["How’s everyone doing?", "Great work this week.", "My calendar is a mosaic.", "Any blockers?"],
    done: ["That’s a wrap.", "Roadmap’s updated.", "Decision made."],
    stuck: ["I need a decision from up top.", "Too many priorities."],
    emotes: ["clipboard", "chart", "note"],
  },
  {
    id: "tester",
    label: "Tester",
    match: /\b(qa|test\w*|quality|sdet|verif\w*)\b/i,
    work: ["Found a bug.", "Can’t reproduce. Yet.", "Edge case: what if it’s empty?", "Running the suite…", "Three failing. Two are flaky.", "Trying it in Safari.", "Clicking everything twice."],
    chat: ["Everything breaks eventually.", "I filed a bug about the coffee machine.", "Have you tried it on a slow connection?"],
    done: ["All passing.", "Signed off.", "Ship it. Carefully."],
    stuck: ["It only fails on Tuesdays.", "Can anyone reproduce this?"],
    emotes: ["bug", "flask", "clipboard"],
  },
  {
    id: "analyst",
    label: "Analyst",
    match: /\b(analyst|analytics|data|bi|finance|insights?|metrics|accountant)\b/i,
    work: ["The numbers don’t add up. Yet.", "Pivot table time.", "Up and to the right.", "Checking the outliers.", "Correlation isn’t causation.", "Building a dashboard.", "This quarter looks interesting."],
    chat: ["Did you see the trend line?", "I made a chart of my coffee intake.", "Statistically, it’s nearly lunch."],
    done: ["Report’s out.", "Dashboard’s live.", "Numbers are in."],
    stuck: ["The data’s missing a month.", "Which metric do we trust?"],
    emotes: ["chart", "clipboard", "idea"],
  },
  {
    id: "designer",
    label: "Designer",
    match: /\b(design\w*|ux|ui|illustrat\w*|brand|creative|artist|art)\b/i,
    work: ["Nudging it two pixels left.", "More whitespace.", "Trying a warmer palette.", "Does this spark joy?", "Prototyping.", "Kerning…", "That icon needs to breathe."],
    chat: ["Have you seen the new font?", "That poster’s crooked.", "I like your jumper. Great colour."],
    done: ["Mockups are up.", "Pixel perfect.", "Handed off to build."],
    stuck: ["I need real copy for this.", "Which one? A or B?"],
    emotes: ["palette", "pen", "idea"],
  },
  {
    id: "writer",
    label: "Writer",
    match: /\b(writer|copy\w*|content|editor|journalist|author|social|comms|communications|marketing|seo|docs|documentation)\b/i,
    work: ["Finding the right word…", "Cutting this paragraph in half.", "The second draft’s better.", "Is “leverage” ever okay?", "Reading it aloud.", "That headline needs work.", "Killing my darlings."],
    chat: ["Read anything good lately?", "I’ve got a great opening line.", "Oxford comma, obviously."],
    done: ["Draft’s done.", "Off to the editor.", "Published!"],
    stuck: ["Writer’s block. Help?", "What’s the angle here?"],
    emotes: ["pen", "book", "idea"],
  },
  {
    id: "researcher",
    label: "Researcher",
    match: /\b(research\w*|scien\w*|scholar|explor\w*|investigat\w*|librarian)\b/i,
    work: ["Reading the paper.", "Interesting…", "Hypothesis: it’s the cache.", "Citation needed.", "Taking notes.", "That contradicts the docs.", "Down a rabbit hole."],
    chat: ["Did you know octopuses have three hearts?", "I found a paper from 1987 about this.", "Fascinating, really."],
    done: ["Findings are in.", "Wrote it up.", "Mystery solved."],
    stuck: ["The sources disagree.", "I need more data."],
    emotes: ["search", "flask", "book"],
  },
  {
    id: "ops",
    label: "Ops",
    match: /\b(sre|ops|devops|infra\w*|sysadmin|security|reliability|cloud)\b/i,
    work: ["Rolling out the canary.", "The graphs look calm.", "Who changed the config?", "Rotating the keys.", "Scaling up.", "It’s always DNS."],
    chat: ["The pager was quiet. Suspicious.", "Uptime is a lifestyle.", "Have you patched your laptop?"],
    done: ["Deployed.", "Back to green.", "All systems normal."],
    stuck: ["The cluster won’t come up.", "Waiting on a firewall rule."],
    emotes: ["gear", "chart", "code"],
  },
  {
    id: "coder",
    label: "Coder",
    match: /\b(engineer\w*|developer|dev|coder|programmer|backend|frontend|front-end|back-end|mobile|full.?stack|architect|software|claude code|general-purpose|helper)\b/i,
    work: ["Who wrote this? Oh.", "One more test and it’s green.", "Refactoring while I’m here.", "Found it: an off-by-one.", "Works on my machine.", "Pushing a fix.", "That’s a lot of TODOs.", "Lint is clean."],
    chat: ["Tabs or spaces? Don’t answer.", "Have you tried turning it off and on?", "I dreamt in TypeScript again."],
    done: ["Shipped.", "Merged!", "All green."],
    stuck: ["This dependency hates me.", "Can you look at this stack trace?"],
    emotes: ["idea", "code", "cup"],
  },
  {
    id: "generalist",
    label: "Generalist",
    work: ["On it.", "Right, next.", "Let’s see.", "Making progress.", "Nearly there.", "That should do it."],
    chat: ["How’s your day going?", "Busy one today.", "Anyone for a cuppa?"],
    done: ["Done!", "That’s that.", "Ticked off."],
    stuck: ["Can you help me with this?", "I’m going round in circles."],
    emotes: ["idea", "note", "star"],
  },
];

export const DEFAULT_PERSONA = "generalist";

/** Personas as set in office.yaml: changes to the built-ins, or new ones. */
export interface PersonaConfig {
  label?: string;
  work?: string[];
  chat?: string[];
  done?: string[];
  stuck?: string[];
  emotes?: string[];
  /** A regular expression (case-insensitive) for roles that should get it. */
  match?: string;
}

/** Built-ins with office.yaml's changes on top, in matching order (custom ones first). */
export function mergePersonas(custom: Record<string, PersonaConfig> = {}): Map<string, Persona> {
  const out = new Map<string, Persona>();
  const make = (id: string, base: Persona | undefined, c: PersonaConfig): Persona => {
    const fallback = BUILTIN_PERSONAS.find((p) => p.id === DEFAULT_PERSONA)!;
    let match = base?.match;
    if (c.match) {
      try {
        match = new RegExp(c.match, "i");
      } catch {
        // normaliseConfig has already warned.
      }
    }
    return {
      id,
      label: c.label ?? base?.label ?? id[0].toUpperCase() + id.slice(1),
      work: c.work?.length ? c.work : base?.work ?? fallback.work,
      chat: c.chat?.length ? c.chat : base?.chat ?? fallback.chat,
      done: c.done?.length ? c.done : base?.done ?? fallback.done,
      stuck: c.stuck?.length ? c.stuck : base?.stuck ?? fallback.stuck,
      emotes: (c.emotes?.filter((e): e is Emote => EMOTES.includes(e as Emote)) ?? []).length
        ? c.emotes!.filter((e): e is Emote => EMOTES.includes(e as Emote))
        : base?.emotes ?? fallback.emotes,
      ...(match ? { match } : {}),
    };
  };
  // New personas match first, so a custom "sales" beats the built-in lead for "Sales lead".
  for (const [id, c] of Object.entries(custom)) {
    if (!BUILTIN_PERSONAS.some((p) => p.id === id)) out.set(id, make(id, undefined, c));
  }
  for (const p of BUILTIN_PERSONAS) out.set(p.id, custom[p.id] ? make(p.id, p, custom[p.id]) : p);
  return out;
}

/** The persona a role suggests: the first match, or the generalist. */
export function personaForRole(role: string | undefined, personas: Map<string, Persona> = mergePersonas()): string {
  if (role) for (const p of personas.values()) if (p.match?.test(role)) return p.id;
  return DEFAULT_PERSONA;
}
