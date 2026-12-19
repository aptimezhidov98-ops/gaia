// Этап 4, кусок 2: микробы («Микробы и грибы», п. 3-4, 8-9, 11; «Почвы», п. 3).
import test from "node:test";
import assert from "node:assert/strict";
import { createWorld, DEFAULT_SETTINGS } from "../src/sim/world.ts";
import { GameClock, HOURS_PER_MONTH, MONTHS_PER_YEAR, type Tick } from "../src/sim/clock.ts";
import { Climate } from "../src/sim/climate.ts";
import { Geology } from "../src/sim/geology.ts";
import { Ocean } from "../src/sim/ocean.ts";
import { Rng } from "../src/sim/random.ts";
import { Soils, type FertilitySource } from "../src/sim/soils.ts";
import { Hydrology } from "../src/sim/hydrology.ts";
import { Vegetation } from "../src/sim/vegetation.ts";
import { Microbes } from "../src/sim/microbes.ts";
import {
  captureState,
  MemoryStorage,
  parseSave,
  restoreState,
  SAVE_FORMAT_VERSION,
  serializeSave,
} from "../src/sim/save.ts";
import { doLoad, doSave } from "../src/ui/saveLoad.ts";

interface Setup {
  world: ReturnType<typeof createWorld>;
  clock: GameClock;
  rng: Rng;
  climate: Climate;
  geology: Geology;
  ocean: Ocean;
  soils: Soils;
  hydrology: Hydrology;
  vegetation: Vegetation;
  microbes: Microbes;
}

function setup(): Setup {
  const world = createWorld(DEFAULT_SETTINGS);
  const clock = new GameClock();
  clock.setSpeed("fast");
  const climate = new Climate(world);
  const geology = new Geology(world);
  const ocean = new Ocean(world, climate);
  const soils = new Soils(world, climate);
  const hydrology = new Hydrology(world, climate, ocean, undefined, soils.permeability);
  const vegetation = new Vegetation(world, climate, hydrology, ocean, soils);
  soils.setCoverSource(vegetation);
  const microbes = new Microbes(world, climate, hydrology, ocean, soils, vegetation);
  soils.setFertilitySource(microbes);
  return { world, clock, rng: new Rng(1), climate, geology, ocean, soils, hydrology, vegetation, microbes };
}

/** Тот же порядок, что в main.ts. */
function tickAll(s: Setup, tick: Tick): void {
  s.climate.onTick(tick);
  s.ocean.onTick(tick);
  s.geology.onTick(tick);
  s.hydrology.onTick(tick);
  s.vegetation.onTick(tick);
  s.microbes.onTick(tick);
  s.soils.onTick(tick, s.hydrology);
}

function months(s: Setup, count: number): void {
  for (let m = 0; m < count; m++) {
    for (const tick of s.clock.advanceHours(HOURS_PER_MONTH)) tickAll(s, tick);
  }
}

const years = (s: Setup, count: number): void => months(s, count * MONTHS_PER_YEAR);

const landCells = (s: Setup): number[] =>
  s.world.cells.map((c) => c.id).filter((i) => s.world.terrain[i].landShare > 0);

const waterCells = (s: Setup): number[] =>
  s.world.cells.map((c) => c.id).filter((i) => s.world.terrain[i].landShare < 1);

const mean = (values: number[]): number => values.reduce((a, b) => a + b, 0) / values.length;

test("старт: числа в границах, разложение только на суше, планктон только в воде", () => {
  const s = setup();
  for (const c of s.world.cells) {
    const t = s.world.terrain[c.id];
    const d = s.microbes.decompositionOf(c.id);
    const f = s.microbes.fertilityContributionOf(c.id);
    const p = s.microbes.planktonOf(c.id);
    for (const v of [d, f, p]) assert.ok(Number.isFinite(v) && v >= 0 && v <= 100, `ячейка ${c.id}: число ${v}`);
    if (t.landShare === 0) assert.ok(d === 0 && f === 0, `в море ${c.id} нет разложения`);
    if (t.landShare === 1) assert.equal(p, 0, `на суше ${c.id} нет планктона`);
  }
  assert.ok(landCells(s).some((i) => s.microbes.decompositionOf(i) > 20), "где-то разложение активное");
  assert.ok(waterCells(s).some((i) => s.microbes.planktonOf(i) > 20), "где-то планктон активный");
});

test("лес разлагает и кормит почву сильнее голой земли", () => {
  const s = setup();
  const forest = landCells(s).filter((i) => s.vegetation.stageOf(i) >= 3);
  const bare = landCells(s).filter((i) => s.vegetation.stageOf(i) === 0);
  assert.ok(forest.length > 0 && bare.length > 0);
  assert.ok(
    mean(forest.map((i) => s.microbes.decompositionOf(i))) > mean(bare.map((i) => s.microbes.decompositionOf(i))),
  );
  assert.ok(
    mean(forest.map((i) => s.microbes.fertilityContributionOf(i))) >
      mean(bare.map((i) => s.microbes.fertilityContributionOf(i))),
  );
});

test("планктон идёт за температурой воды: у лучшей температуры его больше, чем у худшей", () => {
  const s = setup();
  const wet = waterCells(s)
    .map((i) => ({ i, wt: s.ocean.waterTemperature(i) as number }))
    .filter((x) => x.wt !== null)
    .sort((a, b) => Math.abs(a.wt - 14) - Math.abs(b.wt - 14));
  const k = Math.max(3, Math.floor(wet.length / 10));
  const best = wet.slice(0, k).map((x) => s.microbes.planktonOf(x.i));
  const worst = wet.slice(-k).map((x) => s.microbes.planktonOf(x.i));
  assert.ok(mean(best) > mean(worst), `лучшие ${mean(best)}, худшие ${mean(worst)}`);
});

test("загрязнение почвы угнетает микробы", () => {
  const s = setup();
  const cell = landCells(s).find((i) => s.microbes.decompositionOf(i) >= 10);
  assert.ok(cell !== undefined);
  const before = s.microbes.decompositionOf(cell);
  s.soils.addPollution(cell, 80);
  for (let y = 0; y < 15; y++) s.microbes.stepYear();
  assert.ok(s.microbes.decompositionOf(cell) < before * 0.4, "активность упала");
});

test("нарушение снижает активность, потом она восстанавливается", () => {
  const s = setup();
  const cell = landCells(s).find((i) => s.microbes.decompositionOf(i) >= 20);
  assert.ok(cell !== undefined);
  const d0 = s.microbes.decompositionOf(cell);
  const f0 = s.microbes.fertilityContributionOf(cell);
  s.microbes.disturb(cell, 0.8);
  assert.ok(s.microbes.decompositionOf(cell) < d0 * 0.3);
  assert.ok(s.microbes.fertilityContributionOf(cell) < f0 * 0.3 + 0.1);
  for (let y = 0; y < 15; y++) s.microbes.stepYear();
  assert.ok(Math.abs(s.microbes.decompositionOf(cell) - d0) <= d0 * 0.05 + 0.1, "вернулось к норме");
  // Море и неверные числа ничего не меняют.
  const sea = s.world.cells.map((c) => c.id).find((i) => s.world.terrain[i].landShare === 0);
  assert.ok(sea !== undefined);
  const snapshot = s.microbes.getState();
  s.microbes.disturb(sea, 1);
  s.microbes.disturb(cell, Number.NaN);
  s.microbes.disturb(cell, -1);
  assert.deepEqual(s.microbes.getState(), snapshot);
});

test("плодородие восстанавливается быстрее там, где микробы активнее", () => {
  const s = setup();
  const run = (source: FertilitySource | null): number => {
    const soils = new Soils(s.world, s.climate);
    soils.setCoverSource(s.vegetation);
    soils.setFertilitySource(source);
    for (const i of landCells(s)) soils.addFertility(i, -50);
    for (let y = 0; y < 10; y++) soils.stepYear(s.hydrology);
    let sum = 0;
    for (const i of landCells(s)) sum += soils.fertilityOf(i);
    return sum;
  };
  const none = run(null);
  const low = run({ fertilityContributionOf: () => 0 });
  const high = run({ fertilityContributionOf: () => 100 });
  assert.ok(low < none && none < high, `без микробов ${none}, вялые ${low}, активные ${high}`);
});

test("тот же старт даёт тот же результат", () => {
  const a = setup();
  const b = setup();
  years(a, 30);
  years(b, 30);
  assert.deepEqual(a.microbes.getState(), b.microbes.getState());
  assert.deepEqual(a.soils.getState(), b.soils.getState());
});

test("сохранение и загрузка: микробы и ход после загрузки те же", () => {
  const a = setup();
  years(a, 10);
  const data = captureState(
    1,
    DEFAULT_SETTINGS,
    a.clock,
    a.rng,
    a.climate,
    a.ocean,
    a.geology,
    a.hydrology,
    a.soils,
    a.vegetation,
    a.microbes,
  );
  assert.equal(data.version, SAVE_FORMAT_VERSION);
  assert.ok(data.microbes);
  const parsed = parseSave(serializeSave(data));
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.data.microbes, data.microbes);
  assert.deepEqual(parsed.filled, []);

  const b = restoreState(parsed.data);
  assert.deepEqual(b.microbes.getState(), a.microbes.getState());
  years(a, 10);
  const bs: Setup = { ...b, clock: b.clock };
  bs.clock.setSpeed("fast");
  years(bs, 10);
  assert.deepEqual(b.microbes.getState(), a.microbes.getState());
  assert.deepEqual(b.soils.getState(), a.soils.getState());
  assert.deepEqual(b.vegetation.getState(), a.vegetation.getState());
});

test("старое сохранение открывается: микробы строятся заново", () => {
  const a = setup();
  years(a, 3);
  const data = captureState(
    1,
    DEFAULT_SETTINGS,
    a.clock,
    a.rng,
    a.climate,
    a.ocean,
    a.geology,
    a.hydrology,
    a.soils,
    a.vegetation,
  );
  const old = JSON.parse(serializeSave(data));
  old.version = 7;
  const parsed = parseSave(JSON.stringify(old));
  assert.ok(parsed.ok);
  assert.ok(parsed.filled.includes("microbes"));
  assert.equal(parsed.data.microbes, undefined);
  const b = restoreState(parsed.data);
  const land = b.world.cells.map((c) => c.id).filter((i) => b.world.terrain[i].landShare > 0);
  assert.ok(land.some((i) => b.microbes.decompositionOf(i) > 0));
  assert.ok(land.every((i) => b.microbes.decompositionOf(i) <= 100));
});

test("повреждённые микробы в сохранении отклоняются с понятным сообщением", () => {
  const a = setup();
  const data = captureState(
    1,
    DEFAULT_SETTINGS,
    a.clock,
    a.rng,
    a.climate,
    a.ocean,
    a.geology,
    a.hydrology,
    a.soils,
    a.vegetation,
    a.microbes,
  );
  const broken = JSON.parse(serializeSave(data));
  broken.microbes.plankton = broken.microbes.plankton.slice(1);
  const r1 = parseSave(JSON.stringify(broken));
  assert.ok(!r1.ok);
  assert.match(r1.message, /микроб/);
  const broken2 = JSON.parse(serializeSave(data));
  broken2.microbes.decomposition[0] = 101;
  assert.ok(!parseSave(JSON.stringify(broken2)).ok);
  const broken3 = JSON.parse(serializeSave(data));
  broken3.microbes.fertility[3] = -1;
  assert.ok(!parseSave(JSON.stringify(broken3)).ok);
});

test("кнопки «Сохранить» и «Загрузить» возвращают микробы", () => {
  const s = setup();
  const storage = new MemoryStorage();
  years(s, 5);
  const saved = s.microbes.getState();
  const msg = doSave(
    storage,
    1,
    DEFAULT_SETTINGS,
    s.clock,
    s.rng,
    s.climate,
    s.ocean,
    s.geology,
    s.hydrology,
    s.soils,
    s.vegetation,
    s.microbes,
  );
  assert.match(msg, /Сохранено/);
  for (const i of landCells(s)) s.microbes.disturb(i, 1);
  assert.notDeepEqual(s.microbes.getState(), saved);
  const res = doLoad(
    storage,
    DEFAULT_SETTINGS,
    s.clock,
    s.rng,
    s.climate,
    s.ocean,
    s.geology,
    s.hydrology,
    s.soils,
    s.vegetation,
    s.microbes,
  );
  assert.match(res.message, /Загружено/);
  assert.deepEqual(s.microbes.getState(), saved);
});

test("150 лет без игрока: числа в границах, плодородие почв не уходит в крайности", () => {
  const s = setup();
  const land = landCells(s);
  const share = (): number => mean(land.map((i) => s.soils.fertilityOf(i) / Math.max(1, s.soils.ceilingOf(i))));
  const decomposition0 = mean(land.map((i) => s.microbes.decompositionOf(i)));
  const plankton0 = mean(waterCells(s).map((i) => s.microbes.planktonOf(i)));
  const fertility0 = share();
  years(s, 150);
  const st = s.microbes.getState();
  for (const arr of [st.decomposition, st.fertility, st.plankton]) {
    assert.ok(arr.every((v) => Number.isFinite(v) && v >= 0 && v <= 100));
  }
  const decomposition1 = mean(land.map((i) => s.microbes.decompositionOf(i)));
  const plankton1 = mean(waterCells(s).map((i) => s.microbes.planktonOf(i)));
  assert.ok(Math.abs(decomposition1 - decomposition0) <= decomposition0 * 0.3, `разложение ${decomposition0} -> ${decomposition1}`);
  assert.ok(Math.abs(plankton1 - plankton0) <= plankton0 * 0.3, `планктон ${plankton0} -> ${plankton1}`);
  assert.ok(share() >= fertility0 * 0.8, `плодородие ${fertility0} -> ${share()}`);
});
