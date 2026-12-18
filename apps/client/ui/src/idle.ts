import type { Person } from "./world.ts";

const quick = [
  "stretch",
  "yawn",
  "chin",
  "knuckles",
  "watch",
  "look",
  "think",
  "pen",
  "doodle",
  "brush",
  "coffee",
] as const;
const relaxed = [
  "phone",
  "music",
  "book",
  "cube",
  "plane",
  "basket",
  "plant",
  "selfie",
  "snack",
  "dance",
  "gum",
  "spin",
  "feet",
] as const;
const rare = ["fall", "sandwich", "juggle", "tower", "shades"] as const;
const social = ["wave", "share", "talk", "rps", "send", "peek"] as const;
type Action = (typeof quick | typeof relaxed | typeof rare | typeof social)[number] | "game" | "sleep" | "hide";
export interface Beat {
  action: Action;
  start: number;
  duration: number;
  partner?: string;
  reply?: boolean;
}
interface Habit {
  since: number;
  next: number;
  favourite: Action;
  beat?: Beat;
}

function favourite(id: string): Action {
  let hash = 0;
  for (const ch of id) hash = (31 * hash + ch.charCodeAt(0)) >>> 0;
  return (["game", "book", "coffee", "music", "phone", "cube"] as const)[hash % 6];
}

export function choose(age: number, preferred: Action, random: () => number): Action {
  const pool: Action[] = [...quick];
  if (age >= 30) pool.push(...relaxed);
  if (age >= 120) pool.push("game", "game");
  if (age >= 300) pool.push("sleep", "sleep", "sleep", "sleep");
  if (pool.includes(preferred)) for (let i = 0; i < 5; i++) pool.push(preferred);
  if (age >= 60 && random() < 0.04) return rare[Math.floor(random() * rare.length)];
  return pool[Math.floor(random() * pool.length)];
}

export class IdleDirector {
  private habits = new Map<string, Habit>();
  active = new Map<string, Beat>();

  update(people: Map<string, Person>, now: number, random = Math.random) {
    this.active.clear();
    if (!now) {
      this.habits.clear();
      return;
    }
    for (const id of this.habits.keys()) if (!people.has(id)) this.habits.delete(id);
    const ready = new Map<Person, Habit>();
    for (const p of people.values()) {
      if (p.kind) continue;
      const h = this.habits.get(p.id) ?? { since: now, next: now + 1 + random() * 3, favourite: favourite(p.id) };
      this.habits.set(p.id, h);
      const b = h.beat;
      if (b && now >= b.start + b.duration) h.beat = undefined;
      if (p.st !== "idle") {
        h.since = now;
        h.next = now + 2;
        if (p.st === "working" && h.beat?.action === "game") h.beat = { action: "hide", start: now, duration: 0.35 };
        if (p.st === "working" && h.beat?.action === "hide") this.active.set(p.id, h.beat);
        else h.beat = undefined;
        continue;
      }
      if (p.go || p.carry || p.ask || p.pose !== "sit" || p.act !== "At their desk") {
        h.beat = undefined;
        h.next = now + 1;
        if (!p.go && p.pose === "sofa" && p.act === "Reading")
          this.active.set(p.id, { action: "book", start: now - (now % 8), duration: 8 });
        if (!p.go && p.pose === "sit" && p.icon === "cup")
          this.active.set(p.id, { action: "coffee", start: now - (now % 5), duration: 5 });
        continue;
      }
      ready.set(p, h);
    }
    for (const [p, h] of ready) {
      const other = people.get(h.beat?.partner ?? "");
      if (h.beat?.partner && (!other || ready.get(other)?.beat?.partner !== p.id)) h.beat = undefined;
      if (!h.beat && now >= h.next) {
        let partner: Person | undefined;
        let distance = 140;
        if (random() < 0.27)
          for (const [q, k] of ready) {
            if (q === p || k.beat || Math.abs(q.px! - p.px!) < 15 || k.next > now + 1) continue;
            const d = Math.hypot(q.px! - p.px!, q.py! - p.py!);
            if (d < distance) {
              distance = d;
              partner = q;
            }
          }
        const action = partner
          ? social[Math.floor(random() * social.length)]
          : choose(now - h.since, h.favourite, random);
        const duration = action === "sleep" ? 9 : action === "game" ? 7 : 4 + random() * 2;
        h.beat = { action, start: now, duration, partner: partner?.id };
        h.next = now + duration + 2 + random() * 4;
        if (partner) {
          const k = ready.get(partner)!;
          k.beat = { ...h.beat, partner: p.id, reply: true };
          k.next = h.next + 1;
          this.active.set(partner.id, k.beat);
        }
      }
      if (h.beat) this.active.set(p.id, h.beat);
    }
  }
}
