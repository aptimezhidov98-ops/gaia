// Этап 5, кусок 6: экономика и обмен с природой («Архитектурный документ», п. 5; «Человечество», п. 6 и 11).
import test from "node:test";
import assert from "node:assert/strict";
import { createWorld, DEFAULT_SETTINGS } from "../src/sim/world.ts";
import { GameClock, HOURS_PER_MONTH } from "../src/sim/clock.ts";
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
import { Nature } from "../src/sim/nature.ts";
import { societyTick } from "../src/sim/society.ts";
import { ensureCities, updateCities } from "../src/sim/cities.ts";
import {
  economyTick,
  humanPressure,
  INCOME_PER_PERSON,
  monthExchange,
  wildShare,
  yearExchange,
} from "../src/sim/economy.ts";
import { captureState, parseSave, restoreState, serializeSave } from "../src/sim/save.ts";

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

const sources = (s: Setup) => ({
  world: s.world, humans: s.humans, landUse: s.landUse, soils: s.soils,
  water: s.hydrology, geology: s.geology, climate: s.climate, vegetation: s.vegetation,
});

/** Тот же порядок расчёта, что в main.ts. */
function run(s: Setup, months: number): void {
  for (let m = 0; m < months; m++) {
    for (const tick of s.clock.advanceHours(HOURS_PER_MONTH)) {
      s.climate.onTick(tick);
      s.ocean.onTick(tick);
      s.geology.onTick(tick);
      s.hydrology.onTick(tick);
      s.vegetation.onTick(tick);
      s.microbes.onTick(tick);
      s.animals.onTick(tick);
      s.soils.onTick(tick, s.hydrology);
      s.nature.onTick(tick);
      societyTick(tick, { world: s.world, humans: s.humans, nature: s.nature, landUse: s.landUse, soils: s.soils });
      updateCities(tick, s.humans);
      economyTick(tick, sources(s));
    }
  }
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const cellIds = (s: Setup) => s.world.terrain.map((_, i) => i);
const reserveTotal = (s: Setup) => sum(cellIds(s).map((i) => s.geology.reserveOf(i)));

test("месяц: блоки получают средства по числу людей", () => {
  const s = setup();
  monthExchange(sources(s));
  for (let b = 0; b < s.world.blocks.length; b++) {
    const expected = s.humans.blockPopulationOf(b) * INCOME_PER_PERSON;
    assert.ok(Math.abs(s.humans.fundsOf(b) - expected) < 0.02, `блок ${b}`);
  }
});

test("год: добыча только там, где люди; блоки получают сырьё", () => {
  const s = setup();
  const before = cellIds(s).map((i) => s.geology.reserveOf(i));
  yearExchange(sources(s));
  for (const i of cellIds(s)) {
    if (s.humans.populationOf(i) === 0) assert.equal(s.geology.reserveOf(i), before[i]);
  }
  assert.ok(reserveTotal(s) < sum(before));
  assert.ok(sum(s.humans.getState().raw) > 0);
});

test("забор воды: озёра и подземные воды убывают, где нет реки", () => {
  const s = setup();
  const before = s.hydrology.getState();
  monthExchange(sources(s));
  const after = s.hydrology.getState();
  let taken = 0;
  for (const i of cellIds(s)) {
    const delta = before.lake[i] + before.ground[i] - after.lake[i] - after.ground[i];
    if (s.hydrology.isRiver(i) || s.humans.populationOf(i) === 0) assert.ok(Math.abs(delta) < 0.005);
    taken += delta;
  }
  assert.ok(taken > 0);
});

test("загрязнение появляется у людей, а самую грязную землю чистят", () => {
  const s = setup();
  ensureCities(s.humans);
  monthExchange(sources(s));
  assert.ok(cellIds(s).some((i) => s.soils.pollutionOf(i) > 0));
  const empty = cellIds(s).find((i) => s.soils.kindOf(i) !== null && s.humans.populationOf(i) === 0)!;
  s.soils.addPollution(empty, 50);
  const block = s.world.regions[s.world.regionOfCell[empty]].block;
  if (s.humans.blockPopulationOf(block) >= 100_000) {
    monthExchange(sources(s));
    assert.ok(s.soils.pollutionOf(empty) < 50);
  }
});

test("давление и доля дикой суши считаются", () => {
  const s = setup();
  const pressure = humanPressure(sources(s));
  assert.ok(pressure > 0 && pressure < 1);
  const wild = wildShare(sources(s));
  assert.ok(wild > 0 && wild < 1);
});

test("100 лет без игрока: люди, земля, климат и недра без крайностей", () => {
  const s = setup();
  const people = s.humans.totalPopulation();
  const reserve = reserveTotal(s);
  run(s, 1200);
  const now = s.humans.totalPopulation();
  assert.ok(now > people * 0.5 && now < people * 3, `людей было ${people}, стало ${now}`);
  assert.ok(wildShare(sources(s)) > 0.25, `дикой суши ${wildShare(sources(s))}`);
  assert.ok(s.climate.greenhouse > 0, "выбросы не дошли до климата");
  assert.ok(s.climate.greenhouse < 0.2, `газы ${s.climate.greenhouse}`);
  assert.ok(reserveTotal(s) > reserve * 0.8, `недра ${reserveTotal(s)} из ${reserve}`);
});

test("тот же seed даёт то же; сохранение помнит средства, сырьё и воду", () => {
  const a = setup();
  const b = setup();
  run(a, 36);
  run(b, 36);
  assert.deepEqual(a.humans.getState(), b.humans.getState());
  const save = captureState(
    1, DEFAULT_SETTINGS, a.clock, a.rng, a.climate, a.ocean, a.geology, a.hydrology, a.soils,
    a.vegetation, a.microbes, a.animals, a.humans, a.landUse, a.nature,
  );
  const parsed = parseSave(serializeSave(save));
  assert.ok(parsed.ok);
  const back = restoreState(parsed.data);
  assert.deepEqual(back.humans.getState(), a.humans.getState());
  assert.deepEqual(back.hydrology.getState(), a.hydrology.getState());
  assert.equal(back.climate.greenhouse, a.climate.greenhouse);
});
