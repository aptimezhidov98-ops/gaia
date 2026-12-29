import { test } from "node:test";
import assert from "node:assert/strict";
import { developmentOf, epochOf, noteDisaster, researchTick, TECHS, type ResearchSources } from "../src/sim/research.ts";
import { TECH_COUNT } from "../src/sim/researchState.ts";
import { newThreats, THREAT_NAMES, validateThreats, type ThreatState } from "../src/sim/threats.ts";

const year = { kind: "year" };
const threat = (name: (typeof THREAT_NAMES)[number]): number => THREAT_NAMES.indexOf(name);

/** Два одинаковых блока по одной ячейке суши. */
function small() {
  const lean = new Array<number>(12).fill(0.5);
  const ore = [100, 100];
  let state = { population: [1000, 1000], funds: [0, 0], threats: undefined as ThreatState | undefined };
  const src = {
    world: {
      cells: [{ neighbors: [] }, { neighbors: [] }],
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
  return { lean, ore, src, threats, slots };
}

test("всего 27 технологий, в эпохе 1 их 11", () => {
  assert.equal(TECHS.length, TECH_COUNT);
  assert.equal(TECHS.filter((t) => t.epoch === 1).length, 11);
});

test("три места в разных направлениях, склонность решает в спокойное время", () => {
  const w = small();
  w.lean[3] = 0.9;
  researchTick(year, w.src);
  const dirs = w.slots(0).map((id) => TECHS[id].direction);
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
      for (const id of w.slots(0)) if (id >= 0) assert.equal(TECHS[id].epoch, 1);
    }
  } while (epochOf(w.threats().research!, 0) === 1 && years < 2000);
  console.log("эпоха 2, год", years);
  assert.ok(years > 660 && years < 1310);  assert.ok(developmentOf(w.threats(), 2)[0] >= 9 / 25);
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
  assert.ok(after.some((id) => TECHS[id].name === "города и каменное строительство"));
  assert.equal(after.filter((id) => before.includes(id)).length, 2);
  assert.deepEqual(w.threats().research!.points, points);
});

test("богатые недра ускоряют энергетику", () => {
  const w = small();
  w.ore[0] = 300;
  w.ore[1] = 0;
  for (let y = 0; y < 5; y++) researchTick(year, w.src);
  const p = w.threats().research!.points;
  const metals = TECHS.findIndex((t) => t.name === "металлы и ремесло");
  assert.ok(p[metals] > p[TECH_COUNT + metals]);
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
