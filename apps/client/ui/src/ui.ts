/** The header counts, people list, news feed and agent card. Plain DOM. */
import { conversationPercent, nextPerk, xpForLevel, type AgentEditResult, type PersonStatus } from "@agent-office/protocol";
import { agentEditor } from "./editor.ts";
import type { Connection } from "./connection.ts";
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
  ["Paused", ["paused"]],
  ["Heading out", ["leaving"]],
];

const money = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format((cents || 0) / 100);

function personalityTags(traits: string[]) {
  const tags = el("div", "personality");
  for (const trait of traits) tags.append(el("span", "", trait));
  return tags;
}

function portrait(p: Person) {
  const avatar = canvas(18, 18);
  ctx2d(avatar).drawImage(personSprite(p.id, p.look, 0, "stand", 0, false, false), -8, -5);
  avatar.setAttribute("aria-hidden", "true");
  return avatar;
}

export class Panel {
  private detailsId?: string;
  private search = "";
  private rows = new Map<string, { button: HTMLButtonElement; name: HTMLElement; sub: HTMLElement; look: string }>();
  private headings = new Map<string, HTMLElement>();
  private cardKey = "";
  private dirty = true;
  private lastRefresh = 0;
  private online = false;
  private readonly world: World;
  private readonly renderer: Renderer;

  private editor?: ReturnType<typeof agentEditor>;
  private readonly send: Connection["send"];

  constructor(world: World, renderer: Renderer, send: Connection["send"]) {
    this.send = send;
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

  setOnline(up: boolean, reason?: string): void {
    this.online = up;
    const note = $("#offline");
    note.hidden = up;
    if (!up) note.textContent = `${reason || "Lost the office server"}. Reconnecting…`;
    this.refresh();
  }

  /** A problem that stops the office from being shown at all, or null to clear it. */
  setProblem(text: string | null): void {
    const note = $("#offline");
    note.hidden = !text;
    if (text) note.textContent = text;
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
    const everyone = [...w.people.values()];
    // Agents only: the manager has their own spot, and visitors are just passing through.
    const people = everyone.filter((p) => !p.kind);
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

    $("#sites").hidden = !w.monitors.length;
    $("#sites ul").replaceChildren(...w.monitors.map(m => el("li", m.state === "down" ? "hot" : "", `Rack ${1 + m.slot} · ${m.name} · ${m.state === "repairing" ? "up, awaiting repair" : m.state}`)));

    // Connector status.
    const note = $("#source");
    const quiet = w.sources.filter((s) => !s.online);
    if (!this.online) note.hidden = true;
    else if (!w.sources.length) {
      note.hidden = false;
      note.textContent = "No connectors are sending agents yet. Start one (try agent-office-dummy) and agents will arrive by lift.";
    } else if (quiet.length) {
      note.hidden = false;
      note.textContent = `Lost touch with ${quiet.map((s) => s.name).join(", ")} ${this.ago(Math.max(...quiet.map((s) => s.lastSeen)))} ago.`;
    } else note.hidden = true;

    this.renderList(people, everyone.filter((p) => p.kind === "manager"));

    $("#feed").replaceChildren(
      ...w.feed.slice(0, 40).map((f) => {
        const li = el("li", ["failed", "blocked", "waiting"].includes(f.type) ? "hot" : f.big ? "big" : "");
        li.append(el("span", "", f.text), el("time", "", this.ago(f.at)));
        return li;
      }),
    );
    this.renderCard();
  }

  private renderList(people: Person[], staff: Person[] = []): void {
    const q = this.search.toLowerCase();
    const list = $("#people");
    const children: HTMLElement[] = [];
    for (const [title, states] of GROUPS) {
      const members = people
        .filter((p) => states.includes(p.st) && (!q || `${p.name} ${p.role} ${p.persona ?? ""} ${p.team} ${p.act} ${p.source}`.toLowerCase().includes(q)))
        .sort((a, b) => a.name.localeCompare(b.name));
      if (!members.length) continue;
      children.push(this.heading(title, members.length), ...members.map((p) => this.row(p)));
    }
    const desk = staff.filter((p) => !q || `${p.name} ${p.role} ${p.act}`.toLowerCase().includes(q));
    if (desk.length) children.push(this.heading("Front desk", desk.length), ...desk.map((p) => this.row(p)));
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
      const avatar = portrait(p);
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

  editResult(result: AgentEditResult): void {
    if (this.editor?.id === result.id && this.editor.saving) this.editor.finish(result.error);
  }

  private editButton(p: Person): HTMLButtonElement {
    const button = el("button", "edit-agent", "Edit agent");
    button.onclick = () => {
      const card = $("#card");
      this.editor = agentEditor(p, this.send, () => {
        this.editor = undefined;
        this.cardKey = "";
        this.renderCard();
      });
      card.replaceChildren(this.editor.form);
      card.scrollTop = 0;
      this.editor.form.querySelector("input")?.focus({ preventScroll: true });
    };
    return button;
  }

  private renderCard(): void {
    const w = this.world;
    const card = $("#card");
    if (this.editor) {
      const current = w.people.get(this.editor.id);
      if (this.renderer.selected === this.editor.id && current && current.nameLocked === this.editor.nameLocked) return;
      this.cardKey = "";
      this.editor = undefined;
    }
    if (this.renderer.selected !== this.detailsId || !w.people.has(this.detailsId ?? "")) this.detailsId = undefined;
    const pod = w.layout?.pods.find(p => p.key === this.renderer.selectedPod);
    if (pod?.members) {
      const members = pod.members.map(id => {
        const person = w.people.get(id);
        const owner = person ?? w.layout?.items.find(item => item.agent === id)?.deskOwner;
        return { name: owner?.name ?? id, level: owner?.level ?? 1, here: !!person && person.st !== "leaving" };
      });
      const key = JSON.stringify(["pod", pod, members, this.online]);
      card.hidden = false;
      if (this.cardKey === key) return;
      this.cardKey = key;
      const close = el("button", "x", "×");
      close.setAttribute("aria-label", "Close");
      close.onclick = () => this.renderer.select(null);
      const list = el("dl", "roster");
      for (const member of members) {
        list.append(el("dt", "", member.name + (member.here ? "" : " · Offline")), el("dd", "", `Level ${member.level}`));
      }
      const count = members.length;
      card.replaceChildren(close, el("h2", "", pod.name),
        el("p", "role", `${count} agent${count === 1 ? "" : "s"} · ${members.filter(m => m.here).length} online`), list);
      card.scrollTop = 0;
      const remove = el("button", "delete-pod", "Delete section");
      remove.disabled = !this.online;
      remove.onclick = () => {
        if (!confirm(`Delete “${pod.name}” from the office for everyone? Agent definitions and XP are kept. Agents return when their connector next reports them online.`)) return;
        if (this.send({ t: "deletePod", key: pod.key, members: pod.members })) this.renderer.select(null);
        else remove.disabled = true;
      };
      card.append(remove);
      return;
    }
    const slot = this.renderer.selectedRack;
    if (slot !== null && w.layout?.items.some(item => item.rack === slot)) {
      const site = w.monitors.find(m => m.slot === slot);
      const key = JSON.stringify(["rack", slot, site, w.timezone]);
      card.hidden = false;
      if (this.cardKey === key) return;
      this.cardKey = key;
      const close = el("button", "x", "×");
      close.setAttribute("aria-label", "Close");
      close.onclick = () => this.renderer.select(null);
      const details = el("dl");
      if (site) {
        const reported = new Date(site.at * 1000).toLocaleString(undefined, { timeZone: w.timezone, timeZoneName: "short" });
        details.append(
          el("dt", "", "Monitor"), el("dd", "", site.name),
          el("dt", "", "Monitor ID"), el("dd", "", site.id),
          el("dt", "", "Site status"), el("dd", "", site.state === "down" ? "Down" : "Up"),
          el("dt", "", "Last report"), el("dd", "", reported),
        );
        if (site.state === "repairing") details.append(el("dt", "", "Rack"), el("dd", "", "Awaiting repair completion"));
      }
      card.replaceChildren(close, el("h2", "", `Server rack ${slot + 1}`),
        el("p", "role", site ? "Uptime Kuma" : "No monitor assigned"), details);
      return;
    }
    const p = this.renderer.selected ? w.people.get(this.renderer.selected) : undefined;
    if (!p && this.renderer.selected) {
      const owner = w.layout?.items.find(it => it.agent === this.renderer.selected)?.deskOwner;
      if (owner) {
        const key = JSON.stringify(["desk", this.renderer.selected, owner]);
        card.hidden = false;
        if (this.cardKey === key) return;
        this.cardKey = key;
        const close = el("button", "x", "×");
        close.setAttribute("aria-label", "Close");
        close.onclick = () => this.renderer.select(null);
        card.replaceChildren(close, el("h2", "", owner.name),
          el("p", "role", [owner.role, owner.source].filter(Boolean).join(" · ")),
          el("p", "", "Out of office"));
        return;
      }
    }
    card.hidden = !p;
    if (!p) {
      this.cardKey = "";
      return;
    }
    if (this.detailsId === p.id) {
      const peers = [...w.people.values()].filter(q => !q.kind && q.id !== p.id)
        .sort((a, b) => a.name.localeCompare(b.name));
      const key = JSON.stringify(["relationships", p.id, p.name, p.nameLocked, p.gender, p.look, p.traits, p.relationships, peers.map(q => [q.id, q.name, q.look, q.traits])]);
      if (key === this.cardKey) return;
      this.cardKey = key;
      const back = el("button", "", "← Back");
      back.onclick = () => { this.detailsId = undefined; this.renderCard(); };
      const close = el("button", "x", "×");
      close.setAttribute("aria-label", "Close");
      close.onclick = () => this.renderer.select(null);
      const list = el("ol", "relationships");
      for (const q of peers) {
        const score = p.relationships?.[q.id] ?? 0;
        const item = el("li");
        const value = el("b", score > 0 ? "positive" : score < 0 ? "negative" : "", score > 0 ? "+" + score : String(score));
        const name = el("span", "", q.name);
        name.append(el("small", "", conversationPercent(p.traits, q.traits) + "% chat success"));
        item.append(portrait(q), name, value);
        list.append(item);
      }
      card.replaceChildren(back, this.editButton(p), close, el("h2", "details-name", p.name),
        el("h3", "", "Personality"), personalityTags(p.traits), el("h3", "", "Relationships"),
        el("p", "role", "−10 to +10 · Successful chats earn +1, failed chats cost 1."), peers.length ? list : el("p", "", "No other agents in the office."));
      return;
    }
    const key = JSON.stringify([p.id, p.name, p.nameLocked, p.gender, p.look, p.act, p.tool, p.st, p.ask, p.task, p.error, p.xp, p.spent, p.tie, p.ok, p.bad, p.done, p.traits]);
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
    if (p.kind) {
      // The manager (or a visitor): no XP, tasks or spend.
      const dl2 = el("dl");
      dl2.append(el("dt", "", "Now"), el("dd", "", p.act));
      if (p.traits.length) dl2.append(el("dt", "", "Personality"), el("dd", "", p.traits.join(". ")));
      const close2 = el("button", "x", "×");
      close2.setAttribute("aria-label", "Close");
      close2.onclick = () => this.renderer.select(null);
      card.replaceChildren(close2, el("h2", "", p.name), el("p", "role", p.role || "Visitor"), dl2);
      return;
    }
    if (p.gender) row("Gender", p.gender === "male" ? "Male" : "Female");
    row("Now", p.act);
    if (p.st === "blocked") row("Stuck on", p.task?.title);
    row("Using", p.tool);
    row("Error", p.error);
    row("Persona", p.persona);
    if (p.traits.length) row("Personality", personalityTags(p.traits));
    row("Team", p.team);
    row("From", p.source);
    row("Works with", p.tie && w.people.has(p.tie.id) ? `${w.people.get(p.tie.id)!.name} most` : "");
    // Progress to the next level, and what it brings.
    const floor = xpForLevel(p.level);
    const ceil = xpForLevel(p.level + 1);
    const xpBar = el("div", "bar xp");
    xpBar.setAttribute("role", "progressbar");
    xpBar.setAttribute("aria-label", `Experience towards level ${p.level + 1}`);
    xpBar.setAttribute("aria-valuemin", String(floor));
    xpBar.setAttribute("aria-valuemax", String(ceil));
    xpBar.setAttribute("aria-valuenow", String(p.xp));
    const xpFill = el("i");
    xpFill.style.width = Math.min(100, ((p.xp - floor) / (ceil - floor)) * 100) + "%";
    xpBar.append(xpFill);
    row("Experience", `${p.xp} XP, ${ceil - p.xp} to level ${p.level + 1}`);
    row("", xpBar);
    const perk = nextPerk(p.level);
    row("Next upgrade", perk ? `${perk.name[0].toUpperCase()}${perk.name.slice(1)} at level ${perk.level}` : "Every upgrade earned");
    row("Record", `${p.done} task${p.done === 1 ? "" : "s"} done, ${p.ok} good run${p.ok === 1 ? "" : "s"}, ${p.bad} failed`);
    if (p.budget > 0) {
      const bar = el("div", "bar");
      const fill = el("i");
      fill.style.width = Math.min(100, Math.max(0, (p.spent / p.budget) * 100)) + "%";
      bar.append(fill);
      row("This month", `${money(p.spent)} of ${money(p.budget)}`);
      row("", bar);
    } else if (p.spent) row("This month", money(p.spent));

    const details = el("button", "profile");
    details.title = "Agent details and relationships";
    details.setAttribute("aria-label", details.title);
    details.append(portrait(p));
    details.onclick = () => { this.detailsId = p.id; this.renderCard(); card.scrollTop = 0; };
    const parts: Node[] = [close, details, el("h2", "agent-name", p.name), el("p", "role", `${p.role || "Agent"}, level ${p.level}`), this.editButton(p)];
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
