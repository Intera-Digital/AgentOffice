/** The header counts, people list, news feed and agent card. Plain DOM. */
import type { PersonStatus } from "@agent-office/protocol";
import { personSprite } from "./gfx/characters.ts";
import { canvas, ctx2d } from "./gfx/iso.ts";
import type { Renderer } from "./renderer.ts";
import type { Person, World } from "./world.ts";

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

const GROUPS: Array<[string, PersonStatus[]]> = [
  ["Needs you", ["waiting"]],
  ["In trouble", ["failed", "blocked"]],
  ["Working", ["working"]],
  ["Around the office", ["idle"]],
  ["Paused", ["paused", "leaving"]],
];

const money = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format((cents || 0) / 100);

export class Panel {
  private search = "";
  private rows = new Map<string, { button: HTMLButtonElement; name: HTMLElement; sub: HTMLElement; look: string }>();
  private headings = new Map<string, HTMLElement>();
  private cardKey = "";
  private dirty = true;
  private lastRefresh = 0;
  private online = true;
  private readonly world: World;
  private readonly renderer: Renderer;

  constructor(world: World, renderer: Renderer) {
    this.world = world;
    this.renderer = renderer;
    $("#find").addEventListener("input", (e) => {
      this.search = (e.target as HTMLInputElement).value.trim();
      this.refresh();
    });
    setInterval(() => this.tick(), 250);
  }

  /** Something changed; refresh soon (at most four times a second). */
  invalidate(): void {
    this.dirty = true;
  }

  setOnline(up: boolean): void {
    this.online = up;
    $("#offline").hidden = up;
    this.refresh();
  }

  clearSearch(): void {
    $<HTMLInputElement>("#find").value = "";
    this.search = "";
    this.refresh();
  }

  private tick(): void {
    if (this.dirty && performance.now() - this.lastRefresh > 250) this.refresh();
    $("#clock").textContent = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: this.world.timezone }).format(this.world.now() * 1000);
  }

  private ago(at: number): string {
    const s = Math.max(0, this.world.now() - at);
    return s < 50 ? "now" : s < 3300 ? Math.round(s / 60) + "m" : s < 80000 ? Math.round(s / 3600) + "h" : Math.round(s / 86400) + "d";
  }

  refresh(): void {
    this.dirty = false;
    this.lastRefresh = performance.now();
    const w = this.world;
    const people = [...w.people.values()];
    const count = (states: PersonStatus[]) => people.filter((p) => states.includes(p.st)).length;
    const waiting = count(["waiting"]);

    $("#company").textContent = w.company;
    document.title = (waiting ? `(${waiting}) ` : "") + w.company;
    $("#counts").replaceChildren(
      ...([
        [count(["working"]), "working", ""],
        [waiting, "waiting on you", "hot"],
        [count(["failed", "blocked"]), "in trouble", "hot"],
        [w.totals.done, w.totals.done === 1 ? "task done" : "tasks done", ""],
      ] as const).map(([n, label, hot]) => {
        const s = el("span", n && hot ? hot : "");
        s.append(el("b", "", String(n)), " " + label);
        return s;
      }),
    );

    // Connector status.
    const note = $("#source");
    const quiet = w.sources.filter((s) => !s.online);
    if (!this.online) note.hidden = true;
    else if (!w.sources.length) {
      note.hidden = false;
      note.textContent = "No connectors yet. Start one (try `npm run dummy`) and agents will arrive by lift.";
    } else if (quiet.length) {
      note.hidden = false;
      note.textContent = `Lost touch with ${quiet.map((s) => s.name).join(", ")} ${this.ago(Math.max(...quiet.map((s) => s.lastSeen)))} ago.`;
    } else note.hidden = true;

    this.renderList(people);

    $("#feed").replaceChildren(
      ...w.feed.slice(0, 40).map((f) => {
        const li = el("li", ["failed", "blocked", "waiting"].includes(f.type) ? "hot" : f.big ? "big" : "");
        li.append(el("span", "", f.text), el("time", "", this.ago(f.at)));
        return li;
      }),
    );
    this.renderCard();
  }

  private renderList(people: Person[]): void {
    const q = this.search.toLowerCase();
    const list = $("#people");
    const children: HTMLElement[] = [];
    for (const [title, states] of GROUPS) {
      const members = people
        .filter((p) => states.includes(p.st) && (!q || `${p.name} ${p.role} ${p.team} ${p.act} ${p.source}`.toLowerCase().includes(q)))
        .sort((a, b) => a.name.localeCompare(b.name));
      if (!members.length) continue;
      children.push(this.heading(title, members.length), ...members.map((p) => this.row(p)));
    }
    if (!children.length) {
      children.push(el("p", "none", people.length ? "Nobody matches that." : "Nobody works here yet."));
    }
    if (children.length !== list.children.length || children.some((c, i) => c !== list.children[i])) {
      const scroll = list.scrollTop;
      const focus = document.activeElement as HTMLElement | null;
      list.replaceChildren(...children);
      list.scrollTop = scroll;
      if (focus?.isConnected && focus !== document.activeElement) focus.focus({ preventScroll: true });
    }
    for (const id of this.rows.keys()) if (!this.world.people.has(id)) this.rows.delete(id);
  }

  private heading(title: string, n: number): HTMLElement {
    let h = this.headings.get(title);
    if (!h) this.headings.set(title, (h = el("h3")));
    const text = `${title} ${n}`;
    if (h.textContent !== text) h.textContent = text;
    return h;
  }

  private row(p: Person): HTMLButtonElement {
    const look = JSON.stringify(p.look);
    let r = this.rows.get(p.id);
    if (!r || r.look !== look) {
      const button = el("button", "who");
      const avatar = canvas(18, 18);
      ctx2d(avatar).drawImage(personSprite(p.id, p.look, 0, "stand", 0, false, false), -8, -5);
      avatar.setAttribute("aria-hidden", "true");
      const text = el("div");
      const name = el("b");
      const sub = el("span");
      text.append(name, sub);
      button.append(avatar, text);
      button.onclick = () => this.renderer.select(p.id);
      r = { button, name, sub, look };
      this.rows.set(p.id, r);
    }
    if (r.name.textContent !== p.name) r.name.textContent = p.name;
    const sub =
      p.tool && p.st === "working" ? `${p.tool}: ${p.act}`
      : p.st === "waiting" && p.ask ? p.ask.title
      : p.st === "blocked" && p.task ? `Stuck on ${p.task.title}`
      : p.st === "failed" && p.error ? p.error
      : p.act;
    if (r.sub.textContent !== sub) r.sub.textContent = sub;
    r.button.classList.toggle("on", p.id === this.renderer.selected);
    return r.button;
  }

  private renderCard(): void {
    const w = this.world;
    const card = $("#card");
    const p = this.renderer.selected ? w.people.get(this.renderer.selected) : undefined;
    card.hidden = !p;
    if (!p) {
      this.cardKey = "";
      return;
    }
    const key = JSON.stringify([p.id, p.name, p.act, p.tool, p.st, p.ask, p.task, p.error, p.level, p.spent, p.tie, p.ok, p.bad, p.done, p.traits]);
    if (key === this.cardKey) return;
    this.cardKey = key;

    const close = el("button", "x", "×");
    close.setAttribute("aria-label", "Close");
    close.onclick = () => this.renderer.select(null);
    const dl = el("dl");
    const row = (label: string, value: string | Node | null | undefined) => {
      if (value == null || value === "") return;
      const dd = el("dd");
      dd.append(value);
      dl.append(el("dt", "", label), dd);
    };
    row("Now", p.act);
    if (p.st === "blocked") row("Stuck on", p.task?.title);
    row("Using", p.tool);
    row("Error", p.error);
    row("Personality", p.traits.join(". "));
    row("Team", p.team);
    row("From", p.source);
    row("Works with", p.tie && w.people.has(p.tie.id) ? `${w.people.get(p.tie.id)!.name} most` : "");
    row("Record", `${p.done} task${p.done === 1 ? "" : "s"} done, ${p.ok} good run${p.ok === 1 ? "" : "s"}, ${p.bad} failed`);
    if (p.budget > 0) {
      const bar = el("div", "bar");
      const fill = el("i");
      fill.style.width = Math.min(100, Math.max(0, (p.spent / p.budget) * 100)) + "%";
      bar.append(fill);
      row("This month", `${money(p.spent)} of ${money(p.budget)}`);
      row("", bar);
    } else if (p.spent) row("This month", money(p.spent));

    const parts: Node[] = [close, el("h2", "", p.name), el("p", "role", `${p.role || "Agent"}, level ${p.level}`)];
    if (p.ask) {
      const ask = el("div", "ask");
      ask.append(el("b", "", p.ask.title));
      if (p.ask.detail) ask.append(el("p", "", p.ask.detail));
      parts.push(ask);
    }
    parts.push(dl);
    const links = el("div", "links");
    for (const [url, label] of [[p.ask?.url, "Decide"], [p.task?.url, "Open task"], [p.url, "Open agent"]] as const) {
      if (!url || !/^https?:\/\//.test(url)) continue;
      const a = el("a", "go", label);
      a.href = url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      links.append(a);
    }
    if (links.children.length) parts.push(links);
    card.replaceChildren(...parts);
  }
}
