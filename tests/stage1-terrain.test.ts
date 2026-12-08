import { test } from "node:test";
import assert from "node:assert/strict";
import { createWorld } from "../src/sim/world.ts";
import { isCoastal, landSplit, COASTAL_STRIP_SHARE } from "../src/sim/terrain.ts";

const world = createWorld();
const terrain = world.terrain;

test("у каждой ячейки есть высота, тип поверхности и доля суши от 0 до 1", () => {
  assert.equal(terrain.length, world.cells.length);
  for (const t of terrain) {
    assert.ok(t.landShare >= 0 && t.landShare <= 1);
    assert.ok(["sea", "plain", "mountains"].includes(t.surface));
    assert.ok(Number.isInteger(t.height));
  }
});

test("суши на планете примерно четверть-треть", () => {
  const mean = terrain.reduce((sum, t) => sum + t.landShare, 0) / terrain.length;
  assert.ok(mean > 0.2 && mean < 0.4, `доля суши ${mean}`);
});

test("есть море, равнины, горы и береговые ячейки", () => {
  assert.ok(terrain.some((t) => t.surface === "sea"));
  assert.ok(terrain.some((t) => t.surface === "plain"));
  assert.ok(terrain.some((t) => t.surface === "mountains"));
  assert.ok(terrain.some(isCoastal));
});

test("суша выше уровня моря, чисто морские ячейки ниже", () => {
  for (const t of terrain) {
    if (t.landShare > 0) assert.ok(t.height >= 0);
    else assert.ok(t.height < 0);
  }
});

test("береговая суша делится на полосу (пятая часть) и глубь", () => {
  for (const t of terrain) {
    const { strip, interior } = landSplit(t);
    assert.ok(Math.abs(strip + interior - t.landShare) < 1e-9);
    if (isCoastal(t)) assert.ok(Math.abs(strip - t.landShare * COASTAL_STRIP_SHARE) < 1e-9);
    else assert.equal(strip, 0);
  }
});

test("карта одинакова в каждой партии", () => {
  assert.equal(JSON.stringify(createWorld().terrain), JSON.stringify(terrain));
});
