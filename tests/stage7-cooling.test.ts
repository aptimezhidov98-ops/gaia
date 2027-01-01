// Этап 7: похолодание после извержения.
import test from "node:test";
import assert from "node:assert/strict";
import { coolByAsh } from "../src/sim/aftermath.ts";
import type { GameEvent } from "../src/sim/events.ts";
import { createWorld, DEFAULT_SETTINGS } from "../src/sim/world.ts";

test("пепел остужает и проходит, очень сильный задевает всю планету", () => {
  const { cells } = createWorld(DEFAULT_SETTINGS);
  const base = cells.map(() => 0);
  const air = (strength: number, month: number): number[] => {
    const e: GameEvent = { id: 1, kind: "eruption", cell: 0, strength, year: 0, month: 0 };
    const out = cells.map(() => 0);
    coolByAsh([e], month, cells, base, out);
    return out;
  };
  const far = cells.length - 1;
  assert.ok(air(6, 0)[0] < 0);
  assert.equal(air(6, 0)[far], 0);
  assert.equal(air(6, 12)[0], 0);
  assert.ok(air(9, 12)[far] < 0);
  assert.equal(air(9, 36)[0], 0);
  assert.equal(air(3, 0)[0], 0);
});
