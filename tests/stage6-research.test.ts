import { test } from "node:test";
import assert from "node:assert/strict";
import { developmentOf, epochOf, NEIGHBOR_CAP, noteDisaster, researchTick, TECHS, type ResearchSources } from "../src/sim/research.ts";
import { TECH_COUNT } from "../src/sim/researchState.ts";
import { knowledgeOf, newThreats, THREAT_NAMES, validateThreats, type ThreatState } from "../src/sim/threats.ts";

const year = { kind: "year" };
const threat = (name: (typeof THREAT_NAMES)[number]): number => THREAT_NAMES.indexOf(name);
const id = (name: string): number => TECHS.findIndex((t) => t.name === name);

/** Два одинаковых соседних блока по одной ячейке суши. */
function small() {
  const lean = new Array<number>(12).fill(0.5);
  const ore = [100, 100];
  let state = { population: [1000, 1000], funds: [1e9, 1e9], threats: undefined as ThreatState | undefined };
  const src = {
    world: {
      cells: [{ neighbors: [1] }, { neighbors: [0] }],
      terrain: [{ landShare: 1, height: 100 }, { landShare: 1, height: 100 }],
      regions: [{ block: 0, cells: [0] }, { block: 1, cells: [1] }],
      regionOfCell: [0, 1],
      blocks: [{}, {}],
    },
    humans: {
      getState: () => structuredClone(state),
      restore: (s: typeof state) => { state = structuredClone(s); },
      inclinationOf: (b: number, d: number) => lean[b * 6 + d],
    },
    water: { isRiver: () => false, lakeOf: () => 0 },
    soils: { fertilityOf: () => 50 },
    geology: { reserveOf: (i: number) => ore[i] },
    vegetation: { stageOf: () => 4 },
  } as unknown as ResearchSources;
  const threats = (): ThreatState => (state.threats ??= newThreats(2));
  const slots = (b: number): number[] => threats().research!.slots.slice(b * 3, b * 3 + 3);
  const points = (b: number): number =>
    threats().research!.points.slice(b * TECH_COUNT, (b + 1) * TECH_COUNT).reduce((a, x) => a + x, 0);
  const funds = (b: number, value: number): void => { state.funds[b] = value; };
  const learn = (b: number, name: string): void => { threats().research!.done[b * TECH_COUNT + id(name)] = 1; };
  return { lean, ore, src, threats, slots, points, funds, learn };
}

test("всего 27 технологий, в эпохе 1 их 11", () => {
  assert.equal(TECHS.length, TECH_COUNT);
  assert.equal(TECHS.filter((t) => t.epoch === 1).length, 11);
});

test("три места в разных направлениях, склонность решает в спокойное время", () => {
  const w = small();
  w.lean[3] = 0.9;
  researchTick(year, w.src);
  const dirs = w.slots(0).map((t) => TECHS[t].direction);
  assert.equal(new Set(dirs).size, 3);
  assert.equal(dirs[0], 3);
});

test("спокойный блок доходит до эпохи 2 за несколько веков, эпоха 2 не берётся раньше", () => {
  const w = small();
  let years = 0;
  do {
    researchTick(year, w.src);
    years++;
    if (epochOf(w.threats().research!, 0) === 1) {
      for (const t of w.slots(0)) if (t >= 0) assert.equal(TECHS[t].epoch, 1);
    }
  } while (epochOf(w.threats().research!, 0) === 1 && years < 2000);
  console.log("эпоха 2, год", years);
  assert.ok(years > 660 && years < 1310);
  assert.ok(developmentOf(w.threats(), 2)[0] >= 9 / 25);
});

test("тяжёлая беда сразу отдаёт место защите, очки не пропадают; слабая не отдаёт", () => {
  const w = small();
  w.lean[2] = 0.1;
  researchTick(year, w.src);
  const before = w.slots(0);
  const points = w.threats().research!.points.slice();
  noteDisaster(w.threats(), 0, threat("землетрясение"), 5);
  assert.deepEqual(w.slots(0), before);
  noteDisaster(w.threats(), 0, threat("землетрясение"), 8);
  const after = w.slots(0);
  assert.ok(after.some((t) => TECHS[t].name === "города и каменное строительство"));
  assert.equal(after.filter((t) => before.includes(t)).length, 2);
  assert.deepEqual(w.threats().research!.points, points);
});

test("богатые недра ускоряют энергетику", () => {
  const w = small();
  w.ore[0] = 300;
  w.ore[1] = 0;
  for (let y = 0; y < 5; y++) researchTick(year, w.src);
  const p = w.threats().research!.points;
  const metals = id("металлы и ремесло");
  assert.ok(p[metals] > p[TECH_COUNT + metals]);
});

test("с пустой казной наука почти стоит", () => {
  const w = small();
  w.funds(1, 0);
  researchTick(year, w.src);
  assert.ok(w.points(0) > 3 * w.points(1));
});

test("университеты ускоряют исследования", () => {
  const w = small();
  researchTick(year, w.src);
  w.learn(0, "университеты и лаборатории");
  const before = [w.points(0), w.points(1)];
  researchTick(year, w.src);
  assert.ok(w.points(0) - before[0] > 1.2 * (w.points(1) - before[1]));
});

test("наука помогает разобраться в пережитой беде, о невиданной не говорит", () => {
  const w = small();
  researchTick(year, w.src);
  noteDisaster(w.threats(), 0, threat("землетрясение"), 5);
  const start = knowledgeOf(w.threats(), 0, threat("землетрясение"));
  w.learn(0, "календарь и наблюдения");
  for (let y = 0; y < 5; y++) researchTick(year, w.src);
  assert.ok(knowledgeOf(w.threats(), 0, threat("землетрясение")) > start);
  assert.equal(knowledgeOf(w.threats(), 0, threat("извержение")), 0);
});

test("с сильной наукой учатся на беде соседа, но не до конца, и замечают раньше", () => {
  const w = small();
  researchTick(year, w.src);
  for (let n = 0; n < 8; n++) noteDisaster(w.threats(), 1, threat("извержение"), 8);
  for (let y = 0; y < 3; y++) researchTick(year, w.src);
  assert.equal(knowledgeOf(w.threats(), 0, threat("извержение")), 0);
  w.learn(0, "университеты и лаборатории");
  for (let y = 0; y < 3; y++) researchTick(year, w.src);
  const known = knowledgeOf(w.threats(), 0, threat("извержение"));
  assert.ok(known > 0 && known <= NEIGHBOR_CAP);
  assert.ok(developmentOf(w.threats(), 2)[0] > 0.35);
});

test("сохранение не меняет ход, повреждённое не открывается", () => {
  const a = small();
  const b = small();
  for (let y = 0; y < 60; y++) { researchTick(year, a.src); researchTick(year, b.src); }
  const loaded = validateThreats(JSON.parse(JSON.stringify(a.threats())), 2)!;
  assert.deepEqual(loaded, b.threats());
  const bad = JSON.parse(JSON.stringify(a.threats()));
  bad.research.slots[0] = 99;
  assert.equal(validateThreats(bad, 2), null);
});
import { costOf } from "../src/sim/research.ts";

test("у хорошего соседа учиться дешевле, у остальных нет", () => {
  const w = small();
  researchTick(year, w.src);
  const metals = id("металлы и ремесло");
  const full = costOf(w.threats(), 0, metals);
  w.learn(1, "металлы и ремесло");
  w.threats().research!.ties = [0, 1, 0];
  assert.equal(costOf(w.threats(), 0, metals), full);
  w.threats().research!.ties = [0, 1, 0.5];
  assert.equal(costOf(w.threats(), 0, metals), full * 0.75);
});
