/**
 * Breadth-first pathfinding on a half-tile grid around the furniture.
 * Returns waypoints with straight runs collapsed.
 */
import type { Point } from "@agent-office/protocol";
import type { Rect } from "./layout.ts";

export type Router = (fromX: number, fromY: number, toX: number, toY: number) => Point[];

const STEPS: Point[] = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]];

type Area = { x: number; y: number; w: number; h: number };

export function makeRouter({ W, D, solid, areas }: { W: number; D: number; solid: Rect[]; areas?: Area[] }): Router {
  const cols = Math.ceil(W * 2);
  const rows = Math.ceil(D * 2);
  const blocked = new Uint8Array(cols * rows);
  const centre = (i: number) => i / 2 + 0.25;
  const onFloor = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < D &&
    (!areas || areas.some(a => x >= a.x && x <= a.x + a.w && y >= a.y && y <= a.y + a.h));

  // Outside the floor areas is outdoors.
  if (areas) {
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cx = centre(c);
        const cy = centre(r);
        if (!areas.some((a) => cx > a.x && cx < a.x + a.w && cy > a.y && cy < a.y + a.h)) blocked[r * cols + c] = 1;
      }
    }
  }

  for (const [x0, y0, x1, y1] of solid) {
    for (let r = Math.max(0, Math.floor((y0 - 0.4) * 2)); r < Math.min(rows, Math.ceil((y1 + 0.4) * 2)); r++) {
      for (let c = Math.max(0, Math.floor((x0 - 0.4) * 2)); c < Math.min(cols, Math.ceil((x1 + 0.4) * 2)); c++) {
        const cx = centre(c);
        const cy = centre(r);
        if (cx > x0 - 0.12 && cx < x1 + 0.12 && cy > y0 - 0.12 && cy < y1 + 0.12) blocked[r * cols + c] = 1;
      }
    }
  }

  const clamp = (v: number, n: number) => Math.max(0, Math.min(n - 1, Math.floor(v)));

  /** Nearest walkable cell to a point, searching outwards in rings. */
  const nearestFree = (x: number, y: number): number => {
    const c0 = clamp(x * 2, cols);
    const r0 = clamp(y * 2, rows);
    for (let ring = 0; ring < Math.max(cols, rows); ring++) {
      let best = -1;
      let bestDist = Infinity;
      for (let dr = -ring; dr <= ring; dr++) {
        for (let dc = -ring; dc <= ring; dc++) {
          if (Math.max(Math.abs(dc), Math.abs(dr)) !== ring) continue;
          const c = c0 + dc;
          const r = r0 + dr;
          if (c < 0 || r < 0 || c >= cols || r >= rows || blocked[r * cols + c]) continue;
          const dist = (centre(c) - x) ** 2 + (centre(r) - y) ** 2;
          if (dist < bestDist) {
            bestDist = dist;
            best = r * cols + c;
          }
        }
      }
      if (best >= 0) return best;
    }
    return -1;
  };

  const prev = new Int32Array(cols * rows);
  const queue = new Int32Array(cols * rows);

  return (ax, ay, bx, by) => {
    const start = nearestFree(ax, ay);
    const end = nearestFree(bx, by);
    if (start < 0 || end < 0) return [[ax, ay]];
    const cellPoint = (cell: number): Point => [centre(cell % cols), centre(Math.floor(cell / cols))];
    const origin: Point = onFloor(ax, ay) ? [ax, ay] : cellPoint(start);
    prev.fill(-1);
    prev[start] = start;
    queue[0] = start;
    for (let head = 0, tail = 1; head < tail && prev[end] < 0; head++) {
      const cur = queue[head];
      const cx = cur % cols;
      const cy = (cur / cols) | 0;
      for (const [dx, dy] of STEPS) {
        const nx = cx + dx;
        const ny = cy + dy;
        const ni = ny * cols + nx;
        if (nx < 0 || ny < 0 || nx >= cols || ny >= rows || blocked[ni] || prev[ni] >= 0) continue;
        // No cutting corners past furniture.
        if (dx && dy && (blocked[cy * cols + nx] || blocked[ny * cols + cx])) continue;
        prev[ni] = cur;
        queue[tail++] = ni;
      }
    }
    if (prev[end] < 0) return [origin];
    const path: Point[] = onFloor(bx, by) ? [[bx, by]] : [];
    for (let v = end; v !== start; v = prev[v]) path.unshift(cellPoint(v));
    path.unshift(cellPoint(start));
    path.unshift(origin);
    return path.filter((p, i) => {
      const a = path[i - 1];
      const b = path[i + 1];
      return !a || !b || Math.abs((p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0])) > 1e-6;
    });
  };
}
