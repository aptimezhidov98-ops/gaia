// Этап 7: беды и растительность.
import test from "node:test";
import assert from "node:assert/strict";
import { applyEvents } from "../src/sim/aftermath.ts";
import type { EventKind, GameEvent } from "../src/sim/events.ts";
import { createWorld, DEFAULT_SETTINGS } from "../src/sim/world.ts";

function hits(kind: EventKind, strength: number): [number, number][] {
  const { cells } = createWorld(DEFAULT_SETTINGS);
  const list: [number, number][] = [];
  const event: GameEvent = { id: 1, kind, cell: 0, strength, year: 1 };
  applyEvents([event], cells, { disturb: (cell, steps) => void list.push([cell, steps]) });
  return list;
}

test("извержение и оползень уничтожают покров, землетрясение нет", () => {
  assert.deepEqual(hits("quake", 10), []);
  assert.deepEqual(hits("eruption", 3), [[0, 1]]);
  assert.deepEqual(hits("landslide", 7), [[0, 2]]);
  const big = hits("eruption", 9);
  assert.deepEqual(big[0], [0, 4]);
  assert.ok(big.length >= 6, "задеты соседи");
});
