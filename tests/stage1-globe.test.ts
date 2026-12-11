import { test } from "node:test";
import assert from "node:assert/strict";
import { createWorld } from "../src/sim/world.ts";
import { cellCorners, neighborsAround, nearestCell } from "../src/render/geometry.ts";
import { cellColor } from "../src/render/palette.ts";

const world = createWorld();
const cells = world.cells;

test("у каждой ячейки 5-6 углов, лежат на сфере", () => {
  for (const c of cells) {
    const corners = cellCorners(cells, c.id);
    assert.equal(corners.length, c.neighbors.length);
    for (const p of corners) assert.ok(Math.abs(Math.hypot(...p) - 1) < 1e-9);
  }
});

test("соседи по кругу: каждые два подряд тоже соседи друг другу", () => {
  for (const c of cells) {
    const ring = neighborsAround(cells, c.id);
    assert.equal(ring.length, c.neighbors.length);
    ring.forEach((n, i) => {
      const m = ring[(i + 1) % ring.length];
      assert.ok(cells[n].neighbors.includes(m), `ячейка ${c.id}`);
    });
  }
});

test("многоугольники стыкуются без щелей: каждый угол общий ровно у трёх ячеек", () => {
  const key = (p: number[]) => p.map((v) => Math.round(v * 1e5)).join(",");
  const owners = new Map<string, number>();
  for (const c of cells) {
    for (const p of cellCorners(cells, c.id)) {
      owners.set(key(p), (owners.get(key(p)) ?? 0) + 1);
    }
  }
  assert.equal(owners.size, 2 * cells.length - 4);
  for (const count of owners.values()) assert.equal(count, 3);
});

test("ближайшая ячейка к центру ячейки это она сама", () => {
  for (const c of cells) assert.equal(nearestCell(cells, c.position), c.id);
});

test("цвета в допустимых пределах", () => {
  for (const t of world.terrain) {
    for (const v of cellColor(t)) assert.ok(v >= 0 && v <= 1);
  }
});
