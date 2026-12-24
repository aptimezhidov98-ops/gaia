// Этап 5, кусок 5: города («Человечество», п. 4).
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
import { Humans } from "../src/sim/humans.ts";
import {
  CITY_LIMIT,
  ensureCities,
  foundCities,
  nextCities,
  START_CITIES,
  START_MEGA,
  updateCities,
} from "../src/sim/cities.ts";
import { captureState, parseSave, restoreState, serializeSave } from "../src/sim/save.ts";

function setup(seed = 1) {
  const world = createWorld(DEFAULT_SETTINGS);
  const clock = new GameClock();
  const climate = new Climate(world);
  const geology = new Geology(world);
  const ocean = new Ocean(world, climate);
  const soils = new Soils(world, climate);
  const hydrology = new Hydrology(world, climate, ocean, undefined, soils.permeability);
  const humans = new Humans(world, seed, climate, hydrology, soils);
  return { world, clock, rng: new Rng(seed), climate, geology, ocean, soils, hydrology, humans };
}

const capture = (s: ReturnType<typeof setup>) =>
  captureState(
    1, DEFAULT_SETTINGS, s.clock, s.rng, s.climate, s.ocean, s.geology, s.hydrology, s.soils,
    undefined, undefined, undefined, s.humans,
  );

/** 100 ячеек с разным числом людей: 1000, 2000 ... 100000. */
const sample = (): number[] => Array.from({ length: 100 }, (_, i) => (i + 1) * 1000);

test("старт: 30 самых людных ячеек, из них 5 мегаполисов", () => {
  const people = sample();
  const c = foundCities(people);
  assert.equal(c.ids.length, START_CITIES);
  assert.equal(c.ids.filter((i) => people[i] >= c.mega).length, START_MEGA);
  assert.ok(c.ids.every((i) => people[i] >= c.threshold));
});

test("выросшая ячейка получает город, обезлюдевшая теряет", () => {
  const people = sample();
  const c = foundCities(people);
  const gone = c.ids[0];
  people[gone] = 0;
  people[0] = c.threshold + 1;
  const next = nextCities(c, people);
  assert.ok(!next.ids.includes(gone));
  assert.ok(next.ids.includes(0));
});

test("небольшая убыль город не стирает", () => {
  const people = sample();
  const c = foundCities(people);
  people[c.ids[0]] = Math.round(c.threshold * 0.9);
  assert.ok(nextCities(c, people).ids.includes(c.ids[0]));
});

test("городов не больше предела", () => {
  const c = foundCities(sample());
  const many = new Array<number>(500).fill(c.threshold * 3);
  assert.equal(nextCities(c, many).ids.length, CITY_LIMIT);
});

test("настоящий мир: 30 городов на суше, тот же seed даёт то же", () => {
  const a = setup();
  const b = setup();
  const cities = ensureCities(a.humans);
  assert.equal(cities.ids.length, START_CITIES);
  assert.ok(cities.ids.every((i) => a.world.terrain[i].landShare > 0));
  updateCities({ kind: "year" }, a.humans);
  ensureCities(b.humans);
  updateCities({ kind: "year" }, b.humans);
  assert.deepEqual(a.humans.getState().cities, b.humans.getState().cities);
});

test("сохранение и загрузка: города те же", () => {
  const a = setup();
  ensureCities(a.humans);
  const parsed = parseSave(serializeSave(capture(a)));
  assert.ok(parsed.ok);
  assert.deepEqual(restoreState(parsed.data).humans.getState().cities, a.humans.getState().cities);
});

test("старое сохранение без городов открывается, города считаются заново", () => {
  const a = setup();
  const old = JSON.parse(serializeSave(capture(a)));
  old.version = 13;
  const parsed = parseSave(JSON.stringify(old));
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.filled, []);
  assert.equal(ensureCities(restoreState(parsed.data).humans).ids.length, START_CITIES);
});

test("повреждённый список городов отклоняется", () => {
  const a = setup();
  ensureCities(a.humans);
  const text = serializeSave(capture(a));
  for (const mutate of [
    (d: any) => (d.humans.cities = 5),
    (d: any) => (d.humans.cities.threshold = -1),
    (d: any) => d.humans.cities.ids.push(d.humans.cities.ids[0]),
    (d: any) => d.humans.cities.ids.push(999999),
  ]) {
    const broken = JSON.parse(text);
    mutate(broken);
    assert.ok(!parseSave(JSON.stringify(broken)).ok);
  }
});
