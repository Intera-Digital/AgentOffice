import assert from "node:assert/strict";
import test from "node:test";
import { workHour } from "@agent-office/protocol";
import { workChart } from "../ui/src/metrics.ts";

const row = (hour: number, count: number, id = "a") => ({ hour, count, id, name: id, colour: "#abcdef" });

test("the hourly chart zero-fills gaps and caps only the agent breakdown", () => {
  const now = 3600 * 100;
  const rows = Array.from({ length: 21 }, (_, i) => row(now, i + 1, String(i)));
  rows.push(row(now - 24 * 3600, 999), row(now - 23 * 3600, 25, "0"));
  const total = workChart(rows, now, "UTC", false, false);
  assert.deepEqual(total.lines[0].values, [25, ...Array(22).fill(0), 231]);
  const agents = workChart(rows, now, "UTC", false, true);
  assert.equal(agents.count, 256);
  assert.equal(agents.lines.length, 20);
  assert.equal(agents.lines[0].id, "0");
  assert.equal(agents.lines[0].colour, "#abcdef");
  assert.equal(agents.lines.at(-1)?.count, 3);
});

test("daily totals use office midnight and include both repeated hours", () => {
  const now = Date.parse("2026-10-25T01:30Z") / 1000;
  const hour = workHour(now, "Europe/London");
  const rows = [row(hour, 2), row(hour - 3600, 3), row(hour - 7200, 4), row(hour - 10800, 7)];
  const chart = workChart(rows, now, "Europe/London", true, true);
  assert.equal(chart.labels.length, 14);
  assert.deepEqual(chart.lines[0].values.slice(-2), [7, 9]);
  assert.equal(workHour(now, "Asia/Kathmandu"), hour + 900);
});
