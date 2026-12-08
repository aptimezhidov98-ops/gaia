import { test } from "node:test";
import assert from "node:assert/strict";
import { createWorld, DEFAULT_SETTINGS } from "../src/sim/world.ts";
import { cellCount } from "../src/sim/grid.ts";
import { Rng } from "../src/sim/random.ts";

const world = createWorld();

test("число ячеек в пределах 500-1000", () => {
  assert.equal(world.cells.length, cellCount(DEFAULT_SETTINGS.frequency));
  assert.ok(world.cells.length >= 500 && world.cells.length <= 1000);
});

test("у каждой ячейки 5-6 соседей, ровно 12 пятиугольников", () => {
  let pentagons = 0;
  for (const c of world.cells) {
    assert.ok(c.neighbors.length === 5 || c.neighbors.length === 6, `ячейка ${c.id}`);
    if (c.neighbors.length === 5) pentagons++;
  }
  assert.equal(pentagons, 12);
});

test("соседство взаимно", () => {
  for (const c of world.cells) {
    for (const w of c.neighbors) {
      assert.ok(world.cells[w].neighbors.includes(c.id));
    }
  }
});

test("каждая ячейка в одном регионе, регионы связные", () => {
  const seen = new Set<number>();
  for (const r of world.regions) {
    assert.ok(r.cells.length > 0);
    for (const id of r.cells) {
      assert.ok(!seen.has(id));
      seen.add(id);
      assert.equal(world.regionOfCell[id], r.id);
    }
    const inRegion = new Set(r.cells);
    const reached = new Set([r.cells[0]]);
    const stack = [r.cells[0]];
    while (stack.length) {
      for (const w of world.cells[stack.pop()!].neighbors) {
        if (inRegion.has(w) && !reached.has(w)) {
          reached.add(w);
          stack.push(w);
        }
      }
    }
    assert.equal(reached.size, r.cells.length, `регион ${r.id} не связный`);
  }
  assert.equal(seen.size, world.cells.length);
});

test("каждый регион принадлежит ровно одному блоку, блоков 6-8", () => {
  assert.ok(world.blocks.length >= 6 && world.blocks.length <= 8);
  const owners = new Map<number, number>();
  for (const b of world.blocks) {
    assert.ok(b.regions.length > 0);
    for (const rid of b.regions) {
      assert.ok(!owners.has(rid));
      owners.set(rid, b.id);
      assert.equal(world.regions[rid].block, b.id);
    }
  }
  assert.equal(owners.size, world.regions.length);
});

test("одинаковые настройки дают одинаковый мир", () => {
  assert.equal(JSON.stringify(createWorld()), JSON.stringify(world));
});

test("генератор случайных чисел: тот же seed, та же последовательность; состояние сохраняется", () => {
  const a = new Rng(42);
  const b = new Rng(42);
  for (let i = 0; i < 100; i++) assert.equal(a.next(), b.next());
  const saved = a.getState();
  const expected = [a.next(), a.next(), a.next()];
  const c = new Rng(0);
  c.setState(saved);
  assert.deepEqual([c.next(), c.next(), c.next()], expected);
});
