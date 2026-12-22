// Этап 5, кусок 3: показатели природы для людей («Архитектурный документ», п. 6; «Человечество», п. 3 и 6).
import test from "node:test";
import assert from "node:assert/strict";
import { createWorld, DEFAULT_SETTINGS } from "../src/sim/world.ts";
import { GameClock } from "../src/sim/clock.ts";
import { Climate } from "../src/sim/climate.ts";
import { Geology } from "../src/sim/geology.ts";
import { Ocean } from "../src/sim/ocean.ts";
import { Rng } from "../src/sim/random.ts";
import { Soils } from "../src/sim/soils.ts";
import { Hydrology } from "../src/sim/hydrology.ts";
import { Vegetation } from "../src/sim/vegetation.ts";
import { Microbes } from "../src/sim/microbes.ts";
import { Animals } from "../src/sim/animals.ts";
import { Humans } from "../src/sim/humans.ts";
import { LandUse } from "../src/sim/landUse.ts";
import { ENOUGH, Nature, NOBODY, SHORTAGE, STOCK_MONTHS } from "../src/sim/nature.ts";
import { captureState, MemoryStorage, parseSave, restoreState, serializeSave } from "../src/sim/save.ts";
import { doLoad, doSave } from "../src/ui/saveLoad.ts";

function setup(seed = 1) {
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
  const animals = new Animals(world, climate, hydrology, ocean, vegetation, microbes);
  const humans = new Humans(world, seed, climate, hydrology, soils);
  const landUse = new LandUse(world, humans, soils);
  vegetation.setLandUse(landUse);
  animals.setLandUse(landUse);
  soils.setFieldSource(landUse);
  const nature = new Nature({ world, climate, water: hydrology, soils, vegetation, animals, geology, humans, landUse });
  return { world, clock, rng: new Rng(seed), climate, geology, ocean, soils, hydrology, vegetation, microbes, animals, humans, landUse, nature };
}

type Setup = ReturnType<typeof setup>;

const regions = (s: Setup): number[] => s.world.regions.map((_, r) => r);

function capture(s: Setup, withNature = true) {
  return captureState(
    1, DEFAULT_SETTINGS, s.clock, s.rng, s.climate, s.ocean, s.geology, s.hydrology, s.soils,
    s.vegetation, s.microbes, s.animals, s.humans, s.landUse, withNature ? s.nature : undefined,
  );
}

test("старт: запас на год там, где есть люди; показатели в границах", () => {
  const s = setup();
  for (const r of regions(s)) {
    const people = s.humans.regionPopulationOf(r);
    if (people === 0) {
      assert.equal(s.nature.foodLevelOf(r), NOBODY);
      assert.equal(s.nature.waterLevelOf(r), NOBODY);
    } else {
      assert.equal(s.nature.stockMonthsOf(r), STOCK_MONTHS);
    }
    for (const value of [s.nature.woodOf(r), s.nature.stabilityOf(r)]) {
      assert.ok(value >= 0 && value <= 100, `регион ${r}: ${value}`);
    }
    assert.ok(s.nature.resourceRankOf(r) >= 0 && s.nature.resourceRankOf(r) <= 1);
  }
});

test("старт: хотя бы половина людей обеспечена едой и водой", () => {
  const s = setup();
  const total = s.humans.totalPopulation();
  let fed = 0;
  let watered = 0;
  for (const r of regions(s)) {
    if (s.nature.foodLevelOf(r) === ENOUGH) fed += s.humans.regionPopulationOf(r);
    if (s.nature.waterLevelOf(r) === ENOUGH) watered += s.humans.regionPopulationOf(r);
  }
  assert.ok(fed >= total / 2, `едой обеспечено ${Math.round((100 * fed) / total)}%`);
  assert.ok(watered >= total / 2, `водой обеспечено ${Math.round((100 * watered) / total)}%`);
});

test("долгий мороз: урожая нет, запас тает, начинается нехватка", () => {
  const normal = setup();
  const frozen = setup();
  for (let i = 0; i < frozen.world.cells.length; i++) frozen.climate.temperature[i] = -30;
  for (let m = 0; m < 30; m++) {
    normal.nature.stepMonth();
    frozen.nature.stepMonth();
  }
  const sum = (s: Setup) => s.nature.getState().stock.reduce((a, b) => a + b, 0);
  assert.ok(sum(frozen) < sum(normal), `запас: мороз ${sum(frozen)}, норма ${sum(normal)}`);
  assert.ok(regions(frozen).some((r) => frozen.nature.foodLevelOf(r) === SHORTAGE));
});

test("показатели не меняют природу и людей; тот же мир даёт те же числа", () => {
  const a = setup();
  const b = setup();
  const people = a.humans.getState();
  const animals = a.animals.getState();
  for (let m = 0; m < 12; m++) {
    a.nature.stepMonth();
    b.nature.stepMonth();
  }
  assert.deepEqual(a.humans.getState(), people);
  assert.deepEqual(a.animals.getState(), animals);
  assert.deepEqual(a.nature.getState(), b.nature.getState());
});

test("сохранение и загрузка: запас и средние те же", () => {
  const a = setup();
  for (let m = 0; m < 5; m++) a.nature.stepMonth();
  const parsed = parseSave(serializeSave(capture(a)));
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.filled, []);
  assert.deepEqual(restoreState(parsed.data).nature.getState(), a.nature.getState());
});

test("сохранение версии 12 открывается: показатели считаются заново", () => {
  const a = setup();
  const old = JSON.parse(serializeSave(capture(a, false)));
  old.version = 12;
  const parsed = parseSave(JSON.stringify(old));
  assert.ok(parsed.ok);
  assert.equal(parsed.data.nature, undefined);
  assert.deepEqual(restoreState(parsed.data).nature.getState(), a.nature.getState());
});

test("повреждённые показатели в сохранении отклоняются", () => {
  const text = serializeSave(capture(setup()));
  for (const mutate of [
    (d: any) => d.nature.stock.pop(),
    (d: any) => (d.nature.foodRate[0] = -1),
    (d: any) => (d.nature.foodScale = null),
    (d: any) => (d.nature = 5),
  ]) {
    const broken = JSON.parse(text);
    mutate(broken);
    const r = parseSave(JSON.stringify(broken));
    assert.ok(!r.ok);
    assert.match(r.message, /показател/);
  }
});

test("кнопки «Сохранить» и «Загрузить» возвращают запас еды", () => {
  const a = setup();
  const b = setup();
  const custom = a.nature.getState();
  custom.stock = custom.stock.map((v) => Math.round(v / 2));
  a.nature.restore(custom);
  const storage = new MemoryStorage();
  doSave(storage, 1, DEFAULT_SETTINGS, a.clock, a.rng, a.climate, a.ocean, a.geology, a.hydrology, a.soils,
    a.vegetation, a.microbes, a.animals, a.humans, a.landUse, a.nature);
  const res = doLoad(storage, DEFAULT_SETTINGS, b.clock, b.rng, b.climate, b.ocean, b.geology, b.hydrology, b.soils,
    b.vegetation, b.microbes, b.animals, b.humans, b.landUse, b.nature);
  assert.match(res.message, /Загружено/);
  assert.deepEqual(b.nature.getState(), custom);
});
