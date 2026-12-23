// Этап 5, кусок 4: рост, убыль, переселение и движение долей земли («Человечество», п. 3 и 5).
import test from "node:test";
import assert from "node:assert/strict";
import { createWorld, DEFAULT_SETTINGS } from "../src/sim/world.ts";
import { GameClock, HOURS_PER_YEAR } from "../src/sim/clock.ts";
import { Climate } from "../src/sim/climate.ts";
import { Geology } from "../src/sim/geology.ts";
import { Ocean } from "../src/sim/ocean.ts";
import { Soils } from "../src/sim/soils.ts";
import { Hydrology } from "../src/sim/hydrology.ts";
import { Vegetation } from "../src/sim/vegetation.ts";
import { Microbes } from "../src/sim/microbes.ts";
import { Animals } from "../src/sim/animals.ts";
import { Humans } from "../src/sim/humans.ts";
import { CATEGORY_COUNT, LandUse, WILD } from "../src/sim/landUse.ts";
import { Nature } from "../src/sim/nature.ts";
import { moveShares, OPEN_UP, RETURN_BACK, societyTick } from "../src/sim/society.ts";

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
  return { world, clock, climate, geology, ocean, soils, hydrology, vegetation, microbes, animals, humans, landUse, nature };
}

type Setup = ReturnType<typeof setup>;
const YEAR = { kind: "year" };

/** Задаёт всем регионам еду и воду (1 = ровно нужное), запас еды полный. */
function mood(s: Setup, water: (region: number) => number): void {
  const state = s.nature.getState();
  s.world.regions.forEach((_, r) => {
    const people = s.humans.regionPopulationOf(r);
    state.stock[r] = 12 * people;
    state.waterRate[r] = people > 0 ? water(r) : 0;
    state.foodRate[r] = people > 0 ? Math.max(1, water(r)) : 0;
  });
  s.nature.restore(state);
}

const biggest = (s: Setup): number =>
  s.world.regions.reduce((a, _, r) => (s.humans.regionPopulationOf(r) > s.humans.regionPopulationOf(a) ? r : a), 0);

test("достаток: людей становится примерно на 1% больше", () => {
  const s = setup();
  const before = s.humans.totalPopulation();
  mood(s, () => 2);
  societyTick(YEAR, s);
  const after = s.humans.totalPopulation();
  assert.ok(after > before * 1.009 && after < before * 1.011, `${before} → ${after}`);
});

test("воды нет нигде: уйти некуда, людей на 5% меньше", () => {
  const s = setup();
  const before = s.humans.totalPopulation();
  mood(s, () => 0);
  societyTick(YEAR, s);
  const after = s.humans.totalPopulation();
  assert.ok(after > before * 0.949 && after < before * 0.951, `${before} → ${after}`);
});

test("один регион в беде: люди не только гибнут, но и уходят", () => {
  const s = setup();
  const dry = biggest(s);
  const before = s.humans.regionPopulationOf(dry);
  const others = s.humans.totalPopulation() - before;
  mood(s, (r) => (r === dry ? 0 : 2));
  societyTick(YEAR, s);
  assert.ok(s.humans.regionPopulationOf(dry) < before * 0.945);
  assert.ok(s.humans.totalPopulation() - s.humans.regionPopulationOf(dry) > others * 1.009);
});

test("пока только «туго», люди держатся за дом", () => {
  const s = setup();
  const dry = biggest(s);
  const before = s.world.regions.map((_, r) => s.humans.regionPopulationOf(r));
  mood(s, (r) => (r === dry ? 0.8 : 1));
  societyTick(YEAR, s);
  s.world.regions.forEach((_, r) => {
    if (r === dry) assert.ok(s.humans.regionPopulationOf(r) < before[r]);
    else assert.equal(s.humans.regionPopulationOf(r), before[r]);
  });
});

test("земля: освоение не быстрее 1% в год, возврат не быстрее 0,5%", () => {
  const grown = moveShares([1, 0, 0, 0, 0], [0.3, 0.2, 0.4, 0.05, 0.05]);
  assert.ok(1 - grown[WILD] <= OPEN_UP + 0.002 && grown[WILD] < 1);
  const back = moveShares([0.3, 0.2, 0.4, 0.05, 0.05], [1, 0, 0, 0, 0]);
  assert.ok(back[WILD] - 0.3 <= RETURN_BACK + 0.002 && back[WILD] > 0.3);
});

test("не в начале года ничего не меняется", () => {
  const s = setup();
  const people = s.humans.getState();
  const land = s.landUse.getState();
  societyTick({ kind: "month" }, s);
  assert.deepEqual(s.humans.getState(), people);
  assert.deepEqual(s.landUse.getState(), land);
});

test("сто лет без игрока: люди и земля не уходят в крайности, повтор даёт то же", () => {
  const run = (s: Setup, years: number): void => {
    for (let y = 0; y < years; y++) {
      for (const tick of s.clock.advanceHours(HOURS_PER_YEAR)) {
        s.climate.onTick(tick);
        s.ocean.onTick(tick);
        s.geology.onTick(tick);
        s.hydrology.onTick(tick);
        s.vegetation.onTick(tick);
        s.microbes.onTick(tick);
        s.animals.onTick(tick);
        s.soils.onTick(tick, s.hydrology);
        s.nature.onTick(tick);
        societyTick(tick, s);
      }
    }
  };
  const a = setup();
  const b = setup();
  const start = a.humans.totalPopulation();
  run(a, 10);
  run(b, 10);
  assert.deepEqual(a.humans.getState(), b.humans.getState());
  assert.deepEqual(a.landUse.getState(), b.landUse.getState());
  run(a, 90);
  const end = a.humans.totalPopulation();
  console.log(`люди за сто лет: ${start} → ${end}`);
  assert.ok(end > start / 4 && end < start * 3, `люди: ${start} → ${end}`);
  const { deep } = a.landUse.getState();
  for (let i = 0; i < a.world.cells.length; i++) {
    let sum = 0;
    for (let c = 0; c < CATEGORY_COUNT; c++) sum += deep[i * CATEGORY_COUNT + c];
    assert.ok(Math.abs(sum) < 0.003 || Math.abs(sum - 1) < 0.003, `ячейка ${i}: ${sum}`);
  }
});
