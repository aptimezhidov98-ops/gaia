import { test } from "node:test";
import assert from "node:assert/strict";
import { outlookTick, thresholdFor, type OutlookSources } from "../src/sim/outlook.ts";
import {
  knowledgeOf, newThreats, noteEvent, sharesOf, SLOW_FIRST, validateThreats,
} from "../src/sim/threats.ts";

const year = { kind: "year", hours: 0 } as const;
const [FERTILITY, WATER, SEA, WARMING] = [SLOW_FIRST, SLOW_FIRST + 2, SLOW_FIRST + 3, SLOW_FIRST + 4];

/** Маленький мир: два блока, в каждом регион из одной обжитой ячейки. */
function small() {
  const now = { fertility: [60, 60], water: [200, 200], temp: [10, 10], people: [1000, 1000] };
  const terrain = [{ landShare: 1 }, { landShare: 1 }];
  const src = {
    world: { terrain, regions: [{ block: 0, cells: [0] }, { block: 1, cells: [1] }], blocks: [{}, {}] },
    humans: { populationOf: (i: number) => now.people[i] },
    climate: { getState: () => ({ normT: now.temp.flatMap((t) => new Array<number>(12).fill(t)) }) },
    soils: { fertilityOf: (i: number) => now.fertility[i], pollutionOf: () => 0 },
    water: { lakeOf: (i: number) => now.water[i], groundOf: () => 0 },
  } as unknown as OutlookSources;
  return { now, terrain, src };
}

test("порог тревоги от 20 до 5 по развитию", () => {
  assert.equal(thresholdFor(0), 20);
  assert.equal(thresholdFor(1), 5);
  assert.equal(thresholdFor(9), 5);
});

test("спокойный мир: бед нет, доли спокойные", () => {
  const { src } = small();
  const s = newThreats(2);
  for (let y = 0; y < 50; y++) outlookTick(year, src, s);
  assert.ok(s.known.every((v) => v === 0));
  assert.deepEqual(sharesOf(s, 0), { protection: 0.05, research: 0.05, restoration: 0.1, development: 0.8 });
});

test("резкое обеднение почвы замечают, и растут траты на восстановление", () => {
  const { now, src } = small();
  const s = newThreats(2);
  outlookTick(year, src, s);
  now.fertility[0] = 20;
  for (let y = 0; y < 10; y++) outlookTick(year, src, s);
  assert.ok(knowledgeOf(s, 0, FERTILITY) > 0.3);
  assert.equal(knowledgeOf(s, 1, FERTILITY), 0);
  assert.ok(sharesOf(s, 0).restoration > 0.15);
  assert.equal(sharesOf(s, 1).restoration, 0.1);
});

test("очень медленная порча проходит незаметно, развитый блок замечает раньше", () => {
  const { now, src } = small();
  const slow = newThreats(2);
  const keen = newThreats(2);
  for (let y = 0; y < 100; y++) {
    now.fertility[0] = 60 - y * 0.3;
    outlookTick(year, src, slow);
    outlookTick(year, src, keen, [1, 1]);
  }
  assert.equal(knowledgeOf(slow, 0, FERTILITY), 0);
  assert.ok(knowledgeOf(keen, 0, FERTILITY) > 0);
});

test("вода, суша у моря и тепло", () => {
  const { now, terrain, src } = small();
  const s = newThreats(2);
  outlookTick(year, src, s);
  now.water[0] = 100;
  now.temp[0] = 13;
  terrain[0].landShare = 0.9;
  outlookTick(year, src, s);
  for (const t of [WATER, SEA, WARMING]) assert.ok(knowledgeOf(s, 0, t) > 0);
});

test("в регионе без людей тревожиться некому", () => {
  const { now, src } = small();
  const s = newThreats(2);
  now.people[0] = 0;
  outlookTick(year, src, s);
  now.fertility[0] = 0;
  outlookTick(year, src, s);
  assert.equal(knowledgeOf(s, 0, FERTILITY), 0);
});

test("частые удары: не больше половины средств и не резче 0,03 за год", () => {
  const { src } = small();
  const s = newThreats(2);
  let before = sharesOf(s, 0);
  for (let y = 0; y < 40; y++) {
    for (let t = 0; t < 5; t++) noteEvent(s, 0, t, 9);
    outlookTick(year, src, s);
    const after = sharesOf(s, 0);
    assert.ok(Math.abs(after.protection - before.protection) <= 0.0301);
    assert.ok(after.development >= 0.4999);
    before = after;
  }
  assert.ok(before.development < 0.52);
  assert.ok(before.protection > before.research);
});

test("после тишины траты возвращаются к спокойным", () => {
  const { src } = small();
  const s = newThreats(2);
  for (let y = 0; y < 10; y++) {
    noteEvent(s, 0, 0, 5);
    outlookTick(year, src, s);
  }
  const busy = sharesOf(s, 0).development;
  for (let y = 0; y < 100; y++) outlookTick(year, src, s);
  assert.ok(sharesOf(s, 0).development > busy);
});

test("сохранение не меняет ход, старое без долей открывается", () => {
  const { now, src } = small();
  const a = newThreats(2);
  outlookTick(year, src, a);
  now.fertility[0] = 20;
  outlookTick(year, src, a);
  const b = validateThreats(JSON.parse(JSON.stringify(a)), 2)!;
  for (let y = 0; y < 5; y++) {
    outlookTick(year, src, a);
    outlookTick(year, src, b);
  }
  assert.deepEqual(a, b);
  const old = { known: a.known, peak: a.peak, quiet: a.quiet };
  assert.deepEqual(validateThreats(old, 2)!.shares, newThreats(2).shares);
  assert.equal(validateThreats({ ...old, shares: [1] }, 2), null);
});
