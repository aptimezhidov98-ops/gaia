// Этап 7: оползень перекрывает реку на несколько лет.
import test from "node:test";
import assert from "node:assert/strict";
import { riverBlocks, withRiverBlocks } from "../src/sim/aftermath.ts";

test("завал держится столько лет, какова сила оползня", () => {
  const at = (year: number, kind = "landslide") =>
    riverBlocks({ year, tracesOf: (c) => (c === 1 ? [{ kind, strength: 3, year: 10 }] : []) }, 3);
  assert.deepEqual(at(10), [1]);
  assert.deepEqual(at(12), [1]);
  assert.deepEqual(at(13), []);
  assert.deepEqual(at(10, "quake"), []);
});

test("на время месяца вода не идёт дальше, ниже река пересыхает", () => {
  const h = { dir: [1, -1], st: { flowAvg: [300, 100], river: [1, 1] } };
  withRiverBlocks(h, [0], () => {
    assert.equal(h.dir[0], -1);
    h.st.flowAvg[1] = 90;
  });
  assert.equal(h.dir[0], 1);
  assert.equal(h.st.flowAvg[1], 50);
  assert.equal(h.st.river[1], 0);
});
