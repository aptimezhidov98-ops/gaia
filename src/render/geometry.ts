// Геометрия глобуса без всякой графики: углы ячеек и поиск ячейки по точке.
// Ячейка рисуется как многоугольник (шести- или пятиугольник), углы которого
// лежат в центрах соседних треугольников сетки.
import type { Cell } from "../sim/grid.ts";

export type Vec = [number, number, number];

const dot = (a: Vec, b: Vec): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec, b: Vec): Vec => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const normalize = (a: Vec): Vec => {
  const len = Math.hypot(a[0], a[1], a[2]);
  return [a[0] / len, a[1] / len, a[2] / len];
};

/** Соседи ячейки в порядке обхода по кругу (против часовой стрелки, если смотреть снаружи). */
export function neighborsAround(cells: Cell[], id: number): number[] {
  const v = cells[id].position;
  const helper: Vec =
    Math.abs(v[0]) < 0.6 ? [1, 0, 0] : Math.abs(v[1]) < 0.6 ? [0, 1, 0] : [0, 0, 1];
  const u = normalize(cross(v, helper));
  const w = cross(v, u);
  const angleOf = (n: number): number => {
    const p = cells[n].position;
    return Math.atan2(dot(p, w), dot(p, u));
  };
  return [...cells[id].neighbors].sort((a, b) => angleOf(a) - angleOf(b));
}

/** Углы многоугольника ячейки по кругу, на единичной сфере. */
export function cellCorners(cells: Cell[], id: number): Vec[] {
  const ring = neighborsAround(cells, id);
  const v = cells[id].position;
  return ring.map((n, i) => {
    const m = ring[(i + 1) % ring.length];
    const a = cells[n].position;
    const b = cells[m].position;
    return normalize([v[0] + a[0] + b[0], v[1] + a[1] + b[1], v[2] + a[2] + b[2]]);
  });
}

/** Ближайшая к точке на сфере ячейка (по центрам). */
export function nearestCell(cells: Cell[], p: Vec): number {
  let best = 0;
  let bestDot = -Infinity;
  for (let i = 0; i < cells.length; i++) {
    const d = dot(cells[i].position, p);
    if (d > bestDot) {
      bestDot = d;
      best = i;
    }
  }
  return best;
}
