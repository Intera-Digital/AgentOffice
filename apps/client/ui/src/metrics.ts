import { WORK_RETENTION, workHour, workKey, type WorkCount } from "@agent-office/protocol";
import type { World } from "./world.ts";

interface Series {
  id: string;
  name: string;
  colour: string;
  values: number[];
  count: number;
}

export function workChart(rows: Iterable<WorkCount>, now: number, timezone: string, daily: boolean, byAgent: boolean) {
  const hour = workHour(now, timezone);
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" });
  // Use calendar dates for days so a clock change never shifts a task into tomorrow.
  const days = new Map<number, number>();
  const day = (seconds: number) => {
    const cached = days.get(seconds);
    if (cached !== undefined) return cached;
    const parts = Object.fromEntries(date.formatToParts(seconds * 1000).map(p => [p.type, p.value]));
    const midnight = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day));
    days.set(seconds, midnight);
    return midnight;
  };
  const end = daily ? day(now) : hour;
  const step = daily ? 86400000 : 3600;
  const size = daily ? 14 : 24;
  const label = new Intl.DateTimeFormat("en-GB", daily
    ? { timeZone: "UTC", day: "numeric", month: "short" }
    : { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const labels = Array.from({ length: size }, (_, i) => label.format((end - (size - 1 - i) * step) * (daily ? 1 : 1000)));
  const series = new Map<string, Series>();
  let count = 0;
  for (const row of rows) {
    const i = size - 1 - (end - (daily ? day(row.hour) : row.hour)) / step;
    if (!Number.isInteger(i) || i < 0 || i >= size) continue;
    const id = byAgent ? row.id : "";
    let line = series.get(id);
    if (!line) {
      line = { id, name: byAgent ? row.name : "Total", colour: byAgent ? row.colour : "#39696b", count: 0, values: Array(size).fill(0) };
      series.set(id, line);
    }
    line.values[i] += row.count;
    line.count += row.count;
    count += row.count;
  }
  const lines = [...series.values()].sort((a, b) => b.count - a.count || a.id.localeCompare(b.id)).slice(0, 20);
  return { labels, lines, count, capped: series.size > 20 };
}

export class Metrics {
  private dialog = document.querySelector<HTMLDialogElement>("#metrics")!;
  private rows = new Map<string, WorkCount>();
  private timer?: number;
  private daily = false;
  private byAgent = false;
  private world: World;

  constructor(world: World) {
    this.world = world;
    this.dialog.onclose = () => {
      if (!this.dialog.open) window.clearInterval(this.timer);
    };
    this.dialog.querySelector<HTMLButtonElement>(".metrics-head button")!.onclick = () => this.dialog.close();
    this.dialog.querySelectorAll(".metrics-controls div").forEach((group, index) => {
      const buttons = group.querySelectorAll("button");
      buttons.forEach((button, i) => {
        button.onclick = () => {
          buttons.forEach(b => b.setAttribute("aria-pressed", String(b === button)));
          if (index === 0) this.daily = i === 1;
          else this.byAgent = i === 1;
          this.render();
        };
      });
    });
  }

  reset(rows: WorkCount[]) {
    this.rows.clear();
    this.update(rows);
  }

  update(rows: WorkCount[]) {
    for (const row of rows) this.rows.set(workKey(row), row);
    const cutoff = this.world.now() - WORK_RETENTION;
    for (const [key, row] of this.rows) if (row.hour < cutoff) this.rows.delete(key);
    if (this.dialog.open) this.render();
  }

  open() {
    this.dialog.showModal();
    this.render();
    let hour = workHour(this.world.now(), this.world.timezone);
    window.clearInterval(this.timer);
    this.timer = window.setInterval(() => {
      const next = workHour(this.world.now(), this.world.timezone);
      if (next !== hour) {
        hour = next;
        this.render();
      }
    }, 1000);
  }

  private render() {
    const { labels, lines, count, capped } = workChart(this.rows.values(), this.world.now(), this.world.timezone, this.daily, this.byAgent);
    const summary = this.dialog.querySelector(".metrics-summary")!;
    const period = this.daily ? "Last 14 days" : "Last 24 hours";
    summary.textContent = period + " · " + (count ? count + (count === 1 ? " task" : " tasks") : "No completed tasks yet")
      + (capped ? " · Top 20 agents shown" : "");
    const canvas = this.dialog.querySelector("canvas")!;
    const axis = this.dialog.querySelector(".metrics-axis")!;
    const key = this.dialog.querySelector(".metrics-key")!;
    axis.replaceChildren();
    key.replaceChildren();
    const peak = Math.max(1, ...lines.flatMap(line => line.values));
    const ticks = Math.min(4, peak);
    const max = ticks * Math.ceil(peak / ticks);
    const x = (i: number) => 2 + Math.round(i * (canvas.width - 5) / (labels.length - 1));
    const y = (v: number) => canvas.height - 3 - Math.round(v * (canvas.height - 5) / max);
    for (let i = 0; i <= ticks; i++) {
      const tick = document.createElement("span");
      tick.className = "vertical";
      tick.textContent = String(i * max / ticks);
      tick.style.top = (y(i * max / ticks) + 0.5) / canvas.height * 100 + "%";
      axis.append(tick);
    }
    const intervals = canvas.clientWidth < 420 ? 3 : 5;
    for (let i = 0; i <= intervals; i++) {
      const j = Math.round(i * (labels.length - 1) / intervals);
      const tick = document.createElement("span");
      tick.className = "horizontal";
      tick.textContent = labels[j];
      tick.style.left = x(j) / canvas.width * 100 + "%";
      axis.append(tick);
    }
    const c = canvas.getContext("2d")!;
    function draw(active?: Series) {
      c.clearRect(0, 0, canvas.width, canvas.height);
      for (let i = 0; i <= ticks; i++) {
        c.fillStyle = i ? "#eadbc2" : "#a28770";
        c.fillRect(0, y(i * max / ticks), canvas.width, 1);
      }
      for (const line of lines) {
        if (active && active !== line) continue;
        c.fillStyle = line.colour;
        line.values.forEach((v, i) => {
          const a = x(i), b = y(v);
          if (i) {
            const dx = a - x(i - 1), dy = b - y(line.values[i - 1]);
            const steps = Math.max(dx, Math.abs(dy));
            for (let s = 0; s < steps; s++) {
              c.fillRect(a - Math.round(dx * s / steps), b - Math.round(dy * s / steps), 2, 2);
            }
          }
          if (v) c.fillRect(a - 1, b - 1, 4, 4);
        });
      }
    }
    for (const line of this.byAgent ? lines : []) {
      const person = this.world.people.get(line.id);
      if (person) {
        line.name = person.name;
        line.colour = person.look.shirt;
      }
      const item = document.createElement("div");
      item.tabIndex = 0;
      const swatch = document.createElement("i");
      swatch.style.backgroundColor = line.colour;
      const name = document.createElement("span");
      name.textContent = item.title = line.name;
      const total = document.createElement("b");
      total.textContent = String(line.count);
      item.append(swatch, name, total);
      item.onmouseenter = item.onfocus = () => draw(line);
      item.onmouseleave = item.onblur = () => draw();
      key.append(item);
    }
    canvas.setAttribute("aria-label", lines.map(line => line.name + ": " + line.values.map((v, i) => labels[i] + " " + v).join(", ")).join(". ") || summary.textContent);
    draw();
  }
}
