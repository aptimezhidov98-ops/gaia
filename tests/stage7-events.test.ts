// Этап 7, кусок 1: подземные беды.
import test from "node:test";
import assert from "node:assert/strict";
import { Events, type GameEvent } from "../src/sim/events.ts";
import { Geology } from "../src/sim/geology.ts";
import { createWorld, DEFAULT_SETTINGS } from "../src/sim/world.ts";

function make(seed: number) {
  const world = createWorld(DEFAULT_SETTINGS);
  const geology = new Geology({ cells: world.cells, terrain: world.terrain });
  return { world, geology, events: new Events(world.cells, geology, seed) };
}

function run(m: ReturnType<typeof make>, from: number, to: number): GameEvent[] {
  const all: GameEvent[] = [];
  for (let y = from; y <= to; y++) {
    m.geology.stepYear(y);
    for (let k = 0; k < 12; k++) all.push(...m.events.stepMonth());
  }
  return all;
}

test("за 500 лет бед умеренно, очень сильные редки, следов не больше трёх", () => {
  const m = make(1);
  const all = run(m, 1, 500);
  const strong = all.filter((e) => e.strength >= 8).length;
  assert.ok(all.length > 500 && all.length < 1300, `всего ${all.length}`);
  assert.ok(strong >= 10 && strong <= 100, `очень сильных ${strong}`);
  for (const kind of ["eruption", "quake", "landslide"]) {
    assert.ok(all.some((e) => e.kind === kind), `нет вида ${kind}`);
  }
  for (const c of m.world.cells) assert.ok(m.events.tracesOf(c.id).length <= 3);
  assert.equal(new Set(all.map((e) => e.id)).size, all.length);
});

test("тот же seed и загрузка в середине дают тот же ход", () => {
  const a = make(7);
  run(a, 1, 100);
  const b = make(7);
  run(b, 1, 100);
  const c = make(7);
  c.geology.restore(b.geology.getState());
  c.events.restore(b.events.getState());
  assert.deepEqual(run(c, 101, 200), run(a, 101, 200));
});
