// Этап 5, кусок 2: землепользование («Человечество», п. 5; «Архитектурный документ», п. 2 и 5).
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
import { GROUP_COUNT, FISH } from "../src/sim/animalsData.ts";
import { Humans, PEOPLE_MAX } from "../src/sim/humans.ts";
import {
  CATEGORY_COUNT,
  CITY,
  FIELD,
  LandUse,
  STRIP_SHARE,
  validateLandUseState,
  WILD,
} from "../src/sim/landUse.ts";
import {
  captureState,
  MemoryStorage,
  parseSave,
  restoreState,
  SAVE_FORMAT_VERSION,
  serializeSave,
} from "../src/sim/save.ts";
import { doLoad, doSave } from "../src/ui/saveLoad.ts";
import { cellColor, landColor, landLayerColor } from "../src/render/palette.ts";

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
  animals: Animals;
  humans: Humans;
  landUse: LandUse;
}

/** wire: подключать ли землепользование к растениям, животным и почвам (как в main.ts). */
function setup(seed = 1, wire = true): Setup {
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
  if (wire) {
    vegetation.setLandUse(landUse);
    animals.setLandUse(landUse);
    soils.setFieldSource(landUse);
  }
  return { world, clock, rng: new Rng(seed), climate, geology, ocean, soils, hydrology, vegetation, microbes, animals, humans, landUse };
}

/** Сохранение из всех частей партии. */
function capture(s: Setup, withLandUse = true) {
  return captureState(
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
    s.animals,
    s.humans,
    withLandUse ? s.landUse : undefined,
  );
}

const landCells = (s: Setup): number[] =>
  s.world.cells.map((c) => c.id).filter((i) => s.world.terrain[i].landShare > 0);

const mean = (values: number[]): number => values.reduce((a, b) => a + b, 0) / values.length;
const close = (a: number, b: number, eps = 0.0025): boolean => Math.abs(a - b) <= eps;

/** Сколько людьми занято суши ячейки (всё, кроме дикой природы). */
const usedShare = (s: Setup, i: number): number => 1 - s.landUse.shareOf(i, WILD);

test("старт: у суши доли пяти категорий в сумме дают 100%, у моря нули, у небереговой полосы нет", () => {
  const s = setup();
  const st = s.landUse.getState();
  assert.equal(st.deep.length, s.world.cells.length * CATEGORY_COUNT);
  assert.equal(st.strip.length, s.world.cells.length * CATEGORY_COUNT);
  for (const c of s.world.cells) {
    const land = s.world.terrain[c.id].landShare;
    const coastal = land > 0 && land < 1;
    let deep = 0;
    let strip = 0;
    for (let k = 0; k < CATEGORY_COUNT; k++) {
      const d = st.deep[c.id * CATEGORY_COUNT + k];
      const p = st.strip[c.id * CATEGORY_COUNT + k];
      assert.ok(d >= 0 && d <= 1 && p >= 0 && p <= 1, `ячейка ${c.id}: доли в границах`);
      deep += d;
      strip += p;
    }
    assert.ok(close(deep, land > 0 ? 1 : 0), `ячейка ${c.id}: глубь даёт ${deep}`);
    assert.ok(close(strip, coastal ? 1 : 0), `ячейка ${c.id}: полоса даёт ${strip}`);
    assert.equal(s.landUse.isCoastalCell(c.id), coastal);
    if (land === 0) assert.equal(s.landUse.dominantOf(c.id), -1);
    else assert.ok(s.landUse.dominantOf(c.id) >= 0 && s.landUse.dominantOf(c.id) < CATEGORY_COUNT);
  }
});

test("старт: где людей нет, вся земля дикая; поля идут за людьми; город только там, где людей много", () => {
  const s = setup();
  const land = landCells(s);
  const empty = land.filter((i) => s.humans.populationOf(i) === 0);
  assert.ok(empty.length > 0, "есть незаселённая суша");
  for (const i of empty) assert.ok(close(s.landUse.shareOf(i, WILD), 1, 1e-9), `ячейка ${i} дикая`);

  const populated = land
    .filter((i) => s.humans.populationOf(i) > 0)
    .sort((a, b) => s.humans.populationOf(b) - s.humans.populationOf(a) || a - b);
  assert.ok(populated.length >= 4, "есть заселённая суша");
  const half = Math.floor(populated.length / 2);
  const crowded = populated.slice(0, half).map((i) => s.landUse.fieldShareOf(i));
  const sparse = populated.slice(populated.length - half).map((i) => s.landUse.fieldShareOf(i));
  assert.ok(mean(crowded) > mean(sparse), `поля: где людей больше ${mean(crowded)}, где меньше ${mean(sparse)}`);

  for (const i of land) {
    const city = s.landUse.shareOf(i, CITY);
    if (city > 0) {
      const crowd = s.humans.populationOf(i) / (PEOPLE_MAX * s.world.terrain[i].landShare);
      assert.ok(crowd > 0.49, `город в ячейке ${i} при насыщенности ${crowd}`);
    }
    assert.ok(usedShare(s, i) <= 0.9 + 0.003, `в ячейке ${i} что-то остаётся диким`);
  }
});

test("береговая ячейка: полоса и глубь хранятся отдельно, люди делятся по площади", () => {
  const s = setup();
  for (const i of landCells(s)) {
    const pop = s.humans.populationOf(i);
    const strip = s.landUse.peopleIn(i, "strip");
    const deep = s.landUse.peopleIn(i, "deep");
    assert.equal(strip + deep, pop, `ячейка ${i}: люди складываются`);
    if (s.landUse.isCoastalCell(i)) {
      assert.equal(strip, Math.round(STRIP_SHARE * pop));
      for (let k = 0; k < CATEGORY_COUNT; k++) {
        const sum = STRIP_SHARE * s.landUse.shareOfPart(i, "strip", k) + (1 - STRIP_SHARE) * s.landUse.shareOfPart(i, "deep", k);
        assert.ok(close(sum, s.landUse.shareOf(i, k), 1e-9));
      }
    } else {
      assert.equal(strip, 0);
      assert.equal(deep, pop);
      for (let k = 0; k < CATEGORY_COUNT; k++) assert.equal(s.landUse.shareOfPart(i, "strip", k), 0);
    }
  }
});

test("habitatOf: считает долю места по весам категорий и держится в границах", () => {
  const s = setup();
  for (const i of landCells(s)) {
    assert.ok(close(s.landUse.habitatOf(i, [1, 1, 1, 1, 1]), 1, 0.003));
    assert.equal(s.landUse.habitatOf(i, [0, 0, 0, 0, 0]), 0);
    const wildOnly = s.landUse.habitatOf(i, [1, 0, 0, 0, 0]);
    assert.ok(close(wildOnly, s.landUse.shareOf(i, WILD), 1e-9));
    assert.ok(wildOnly <= s.landUse.habitatOf(i, [1, 0.6, 0, 0.6, 0]) + 1e-9);
  }
  const sea = s.world.cells.map((c) => c.id).find((i) => s.world.terrain[i].landShare === 0);
  assert.ok(sea !== undefined);
  assert.equal(s.landUse.habitatOf(sea, [0, 0, 0, 0, 0]), 1);
});

test("тот же мир даёт те же доли", () => {
  assert.deepEqual(setup(1).landUse.getState(), setup(1).landUse.getState());
});

test("сохранение и загрузка: доли те же, формат версии 12, предупреждений нет", () => {
  const a = setup();
  const data = capture(a);
  assert.equal(data.version, SAVE_FORMAT_VERSION);
  assert.ok(data.landUse);
  const parsed = parseSave(serializeSave(data));
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.data.landUse, data.landUse);
  assert.deepEqual(parsed.filled, []);
  const b = restoreState(parsed.data);
  assert.deepEqual(b.landUse.getState(), a.landUse.getState());
});

test("сохранение версии 11 открывается: доли считаются заново, предупреждение одно", () => {
  const a = setup();
  const old = JSON.parse(serializeSave(capture(a, false)));
  old.version = 11;
  const parsed = parseSave(JSON.stringify(old));
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.filled, ["landUse"]);
  assert.equal(parsed.data.landUse, undefined);
  const b = restoreState(parsed.data);
  assert.deepEqual(b.landUse.getState(), a.landUse.getState());
});

test("повреждённое землепользование в сохранении отклоняется с понятным сообщением", () => {
  const a = setup();
  const text = serializeSave(capture(a));
  const li = landCells(a)[0];
  const mutations: ((l: Record<string, number[]>) => void)[] = [
    (l) => l.deep.pop(),
    (l) => l.strip.pop(),
    (l) => (l.deep[0] = -0.5),
    (l) => (l.strip[0] = 1.5),
    (l) => (l.deep[li * CATEGORY_COUNT + WILD] = 0),
  ];
  for (const mutate of mutations) {
    const broken = JSON.parse(text);
    mutate(broken.landUse);
    const r = parseSave(JSON.stringify(broken));
    assert.ok(!r.ok);
    assert.match(r.message, /землепользовани/);
  }
  const notObject = JSON.parse(text);
  notObject.landUse = 5;
  assert.ok(!parseSave(JSON.stringify(notObject)).ok);
  assert.equal(validateLandUseState(null, 3), null);
});

test("кнопки «Сохранить» и «Загрузить» возвращают доли земли", () => {
  const a = setup(1);
  const b = setup(1);
  // У первой партии доли отличаются от начальных: часть дикой природы стала полями.
  const li = landCells(a).find((i) => a.landUse.shareOf(i, WILD) >= 0.2);
  assert.ok(li !== undefined);
  const custom = a.landUse.getState();
  const k = li * CATEGORY_COUNT;
  custom.deep[k + WILD] = Math.round((custom.deep[k + WILD] - 0.1) * 1000) / 1000;
  custom.deep[k + FIELD] = Math.round((custom.deep[k + FIELD] + 0.1) * 1000) / 1000;
  a.landUse.restore(custom);
  assert.notDeepEqual(b.landUse.getState(), a.landUse.getState());

  const storage = new MemoryStorage();
  const msg = doSave(
    storage,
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
    a.animals,
    a.humans,
    a.landUse,
  );
  assert.match(msg, /Сохранено/);
  const res = doLoad(
    storage,
    DEFAULT_SETTINGS,
    b.clock,
    b.rng,
    b.climate,
    b.ocean,
    b.geology,
    b.hydrology,
    b.soils,
    b.vegetation,
    b.microbes,
    b.animals,
    b.humans,
    b.landUse,
  );
  assert.match(res.message, /Загружено/);
  assert.deepEqual(b.landUse.getState(), a.landUse.getState());
});

test("растения: там, где земля занята людьми, их за годы становится меньше, чем без землепользования", () => {
  const withUse = setup(1, true);
  const without = setup(1, false);
  const candidates = landCells(withUse).filter((i) => without.vegetation.totalOf(i) > 5);
  assert.ok(candidates.length > 0);
  const best = candidates.sort((a, b) => usedShare(withUse, b) - usedShare(withUse, a) || a - b)[0];
  assert.ok(usedShare(withUse, best) > 0.05, `самая занятая ячейка: ${usedShare(withUse, best)}`);
  for (let y = 0; y < 40; y++) {
    withUse.vegetation.stepYear();
    without.vegetation.stepYear();
  }
  assert.ok(
    withUse.vegetation.totalOf(best) < without.vegetation.totalOf(best),
    `ячейка ${best}: с землёй ${withUse.vegetation.totalOf(best)}, без ${without.vegetation.totalOf(best)}`,
  );
  let a = 0;
  let b = 0;
  for (const i of landCells(withUse)) {
    a += withUse.vegetation.totalOf(i);
    b += without.vegetation.totalOf(i);
  }
  assert.ok(a < b, `на планете с землёй ${a}, без ${b}`);
});

test("животные: на занятых людьми землях их за годы становится меньше, рыбы не затронуты напрямую", () => {
  const withUse = setup(1, true);
  const without = setup(1, false);
  for (let y = 0; y < 30; y++) {
    withUse.animals.stepYear();
    without.animals.stepYear();
  }
  let a = 0;
  let b = 0;
  for (const i of landCells(withUse)) {
    for (let g = 0; g < GROUP_COUNT; g++) {
      if (g === FISH) continue;
      a += withUse.animals.populationOf(i, g);
      b += without.animals.populationOf(i, g);
    }
  }
  assert.ok(a < b, `наземных животных с землёй ${a}, без ${b}`);
});

test("почвы: поля истощают плодородие и хуже защищают от смыва", () => {
  const withUse = setup(1, true);
  const without = setup(1, false);
  const best = landCells(withUse).sort(
    (x, y) => withUse.landUse.fieldShareOf(y) - withUse.landUse.fieldShareOf(x) || x - y,
  )[0];
  assert.ok(withUse.landUse.fieldShareOf(best) > 0.05, `самая распаханная ячейка: ${withUse.landUse.fieldShareOf(best)}`);
  for (let y = 0; y < 20; y++) {
    withUse.soils.stepYear(withUse.hydrology);
    without.soils.stepYear(without.hydrology);
  }
  assert.ok(
    withUse.soils.fertilityOf(best) < without.soils.fertilityOf(best),
    `ячейка ${best}: с полями ${withUse.soils.fertilityOf(best)}, без ${without.soils.fertilityOf(best)}`,
  );
});

test("отключённое землепользование ничего не меняет", () => {
  const a = setup(1, false);
  const b = setup(1, false);
  b.vegetation.setLandUse(null);
  b.animals.setLandUse(null);
  b.soils.setFieldSource(null);
  for (let y = 0; y < 5; y++) {
    a.vegetation.stepYear();
    b.vegetation.stepYear();
    a.animals.stepYear();
    b.animals.stepYear();
    a.soils.stepYear(a.hydrology);
    b.soils.stepYear(b.hydrology);
  }
  assert.deepEqual(a.vegetation.getState(), b.vegetation.getState());
  assert.deepEqual(a.animals.getState(), b.animals.getState());
  assert.deepEqual(a.soils.getState(), b.soils.getState());
});

test("цвета слоя «Земля»: где больше всего дикой природы и в море остаётся карта, остальное своего цвета", () => {
  const s = setup();
  const base = cellColor(s.world.terrain[0]);
  assert.deepEqual(landLayerColor(base, -1), base);
  assert.deepEqual(landLayerColor(base, WILD), base);
  for (let c = 1; c < CATEGORY_COUNT; c++) assert.notDeepEqual(landLayerColor(base, c), base);
  assert.notDeepEqual(landColor(FIELD), landColor(CITY));
  assert.deepEqual(landColor(-3), landColor(0));
  assert.deepEqual(landColor(99), landColor(CATEGORY_COUNT - 1));
});
