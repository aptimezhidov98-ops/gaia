// Этап 6, кусок 5: отношения блоков, задержка видимости и помощь соседа.
import test from "node:test";
import assert from "node:assert/strict";
import {
  borderOf, delayYears, neighborPairs, relationName, relationOf, relationsTick,
  type RelationsSources, type RelationsWorld,
} from "../src/sim/relations.ts";
import { newResearch, validateResearch } from "../src/sim/researchState.ts";
import { newThreats } from "../src/sim/threats.ts";

const YEAR = { kind: "year" };

/** Два соседних блока, в каждом по одной ячейке с городом. */
const world = {
  cells: [
    { neighbors: [1], position: [1, 0, 0] },
    { neighbors: [0], position: [Math.cos(0.8), Math.sin(0.8), 0] },
  ],
  regions: [{ block: 0, cells: [0] }, { block: 1, cells: [1] }],
  regionOfCell: [0, 1],
  blocks: [{}, {}],
} as unknown as RelationsWorld;

/** Первый блок сыт и напоен, второму не хватает воды. */
function setup(value: number) {
  const threats = newThreats(2);
  threats.research = { ...newResearch(2), ties: [0, 1, value] };
  const state = { population: [1000, 1000], funds: [1000, 0], cities: { ids: [0, 1] }, threats };
  const humans = { getState: () => state, restore: () => {} };
  const nature = { foodRateOf: () => 1.2, waterRateOf: (r: number) => (r === 1 ? 0.5 : 1.2), stockMonthsOf: () => 12 };
  const src = { world, humans, nature, seed: 1 } as unknown as RelationsSources;
  return { src, state, humans: src.humans };
}

test("отношения в начале зависят только от seed", () => {
  assert.deepEqual(neighborPairs(world), [[0, 1]]);
  assert.equal(relationOf(undefined, 7, 0, 1), relationOf(undefined, 7, 1, 0));
  assert.equal(relationName(0.5), "хорошие");
  assert.equal(relationName(0), "нейтральные");
  assert.equal(relationName(-0.5), "враждебные");
});

test("хороший сосед даёт деньги, и отношения теплеют", () => {
  const { src, state } = setup(0.5);
  relationsTick(YEAR, src, undefined);
  assert.equal(state.funds[1], 0); // ещё не узнали
  relationsTick(YEAR, src, undefined);
  assert.equal(state.funds[1], 50);
  assert.ok(relationOf(state.threats, 1, 0, 1) > 0.5);
});

test("нейтральный даёт меньше, враждебный ничего", () => {
  for (const [value, got] of [[0, 20], [-0.5, 0]]) {
    const { src, state } = setup(value);
    relationsTick(YEAR, src, undefined);
    relationsTick(YEAR, src, undefined);
    assert.equal(state.funds[1], got);
  }
});

test("приют зависит от отношений", () => {
  for (const [value, open] of [[0.5, 3], [0, 1.2], [-0.5, 0.4]]) {
    const { src, state, humans } = setup(value);
    state.threats.research!.trouble = [0, 5];
    assert.equal(borderOf(src.world, humans, 1).open(1, 0, true), open);
  }
});

test("наука и связь сокращают задержку", () => {
  const { state } = setup(0);
  const slow = delayYears(world, state.threats, [0, 1], 0, 1);
  state.threats.research!.done.fill(1);
  assert.ok(delayYears(world, state.threats, [0, 1], 0, 1) <= slow);
});

test("отношения сохраняются вместе с исследованиями", () => {
  const r = { ...newResearch(2), ties: [0, 1, -0.4], trouble: [0, 3] };
  const back = validateResearch(JSON.parse(JSON.stringify(r)), 2);
  assert.deepEqual([back?.ties, back?.trouble], [r.ties, r.trouble]);
  assert.equal(validateResearch({ ...r, ties: [0, 1, 4] }, 2), null);
});
