// Этап 5, кусок 1: блоки и люди («Человечество», п. 2-3; «План прототипа ядра», п. 7).
import test from "node:test";
import assert from "node:assert/strict";
import { createWorld, DEFAULT_SETTINGS } from "../src/sim/world.ts";
import { GameClock, MONTHS_PER_YEAR } from "../src/sim/clock.ts";
import { Climate } from "../src/sim/climate.ts";
import { Geology } from "../src/sim/geology.ts";
import { Ocean } from "../src/sim/ocean.ts";
import { Rng } from "../src/sim/random.ts";
import { Soils } from "../src/sim/soils.ts";
import { Hydrology } from "../src/sim/hydrology.ts";
import { Vegetation } from "../src/sim/vegetation.ts";
import { Microbes } from "../src/sim/microbes.ts";
import { Animals } from "../src/sim/animals.ts";
import { DIRECTION_COUNT, ENERGY, Humans, INCLINATION_JITTER, PEOPLE_MAX } from "../src/sim/humans.ts";
import {
  captureState,
  MemoryStorage,
  parseSave,
  restoreState,
  SAVE_FORMAT_VERSION,
  serializeSave,
} from "../src/sim/save.ts";
import { doLoad, doSave } from "../src/ui/saveLoad.ts";
import { cellColor, peopleColor, peopleLayerColor } from "../src/render/palette.ts";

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
}

function setup(seed = 1): Setup {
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
  return { world, clock, rng: new Rng(seed), climate, geology, ocean, soils, hydrology, vegetation, microbes, animals, humans };
}

/** Сохранение из всех частей партии. */
function capture(s: Setup, seed = 1, withHumans = true) {
  return captureState(
    seed,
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
    withHumans ? s.humans : undefined,
  );
}

const landCells = (s: Setup): number[] =>
  s.world.cells.map((c) => c.id).filter((i) => s.world.terrain[i].landShare > 0);

const mean = (values: number[]): number => values.reduce((a, b) => a + b, 0) / values.length;

/** Средняя годовая температура ячейки по климату. */
function annualTemperature(s: Setup, cellId: number): number {
  const rec = s.climate.getState();
  let t = 0;
  for (let m = 0; m < MONTHS_PER_YEAR; m++) t += rec.recT[cellId * MONTHS_PER_YEAR + m];
  return t / MONTHS_PER_YEAR;
}

test("старт: люди только на суше, числа целые и в границах, во льду людей нет", () => {
  const s = setup();
  for (const c of s.world.cells) {
    const n = s.humans.populationOf(c.id);
    assert.ok(Number.isInteger(n) && n >= 0 && n <= PEOPLE_MAX, `ячейка ${c.id}: ${n}`);
    if (s.world.terrain[c.id].landShare === 0) assert.equal(n, 0, `в море ${c.id} нет людей`);
    if (s.hydrology.iceOf(c.id) > 0) assert.equal(n, 0, `во льду ${c.id} нет людей`);
  }
  const land = landCells(s);
  assert.ok(s.humans.totalPopulation() > 0);
  assert.ok(land.some((i) => s.humans.populationOf(i) > 0), "где-то люди живут");
  assert.ok(land.some((i) => s.humans.populationOf(i) === 0), "люди живут не везде");
});

test("людей больше там, где мягкий климат, чем там, где холодно", () => {
  const s = setup();
  const warm: number[] = [];
  const cold: number[] = [];
  for (const i of landCells(s)) {
    const t = annualTemperature(s, i);
    if (t >= 8 && t <= 22) warm.push(s.humans.populationOf(i));
    else if (t < -5) cold.push(s.humans.populationOf(i));
    if (t <= -10) assert.equal(s.humans.populationOf(i), 0, `в сильный холод (${t}) людей нет`);
  }
  assert.ok(warm.length > 0 && cold.length > 0, "на карте есть и тёплые, и холодные ячейки");
  assert.ok(mean(warm) > mean(cold), `в тёплых ${mean(warm)}, в холодных ${mean(cold)}`);
});

test("люди по регионам и блокам складываются в общее число", () => {
  const s = setup();
  const total = s.humans.totalPopulation();
  let byRegion = 0;
  for (const r of s.world.regions) byRegion += s.humans.regionPopulationOf(r.id);
  let byBlock = 0;
  for (const b of s.world.blocks) byBlock += s.humans.blockPopulationOf(b.id);
  assert.equal(byRegion, total);
  assert.equal(byBlock, total);
});

test("блоки: у каждого шесть склонностей 0-1, блоки не одинаковы, запасы пока нулевые", () => {
  const s = setup();
  const st = s.humans.getState();
  assert.equal(st.inclination.length, s.world.blocks.length * DIRECTION_COUNT);
  assert.ok(st.inclination.every((v) => v >= 0 && v <= 1));
  assert.ok(st.raw.every((v) => v === 0) && st.funds.every((v) => v === 0));
  const vectors = new Set<string>();
  for (const b of s.world.blocks) {
    const lean = s.humans.leaningOf(b.id);
    assert.ok(Number.isInteger(lean) && lean >= 0 && lean < DIRECTION_COUNT);
    assert.ok(s.humans.leaningNameOf(b.id).length > 0);
    vectors.add(JSON.stringify(st.inclination.slice(b.id * DIRECTION_COUNT, (b.id + 1) * DIRECTION_COUNT)));
    assert.equal(s.humans.rawOf(b.id), 0);
    assert.equal(s.humans.fundsOf(b.id), 0);
  }
  assert.ok(vectors.size > 1, "склонности блоков различаются");
});

test("склонность идёт за картой: блок с большей долей гор не уступает по энергии блоку с меньшей больше, чем на разброс", () => {
  const s = setup();
  const share = (block: number): number => {
    let land = 0;
    let mountains = 0;
    for (const i of landCells(s)) {
      if (s.world.regions[s.world.regionOfCell[i]].block !== block) continue;
      land++;
      if (s.world.terrain[i].height >= 2000) mountains++;
    }
    return land > 0 ? mountains / land : 0;
  };
  const ids = s.world.blocks.map((b) => b.id).filter((b) => share(b) > 0 || true);
  const sorted = ids.slice().sort((a, b) => share(b) - share(a) || a - b);
  const most = sorted[0];
  const least = sorted[sorted.length - 1];
  assert.ok(share(most) > share(least), "на карте есть блоки с разной долей гор");
  const slack = 2 * INCLINATION_JITTER + 0.011;
  assert.ok(
    s.humans.inclinationOf(most, ENERGY) + slack >= s.humans.inclinationOf(least, ENERGY),
    `энергия: горный блок ${s.humans.inclinationOf(most, ENERGY)}, равнинный ${s.humans.inclinationOf(least, ENERGY)}`,
  );
});

test("тот же seed даёт те же склонности, другой seed другие, люди от seed не зависят", () => {
  const a = setup(1);
  const b = setup(1);
  const c = setup(2);
  assert.deepEqual(a.humans.getState(), b.humans.getState());
  assert.notDeepEqual(a.humans.getState().inclination, c.humans.getState().inclination);
  assert.deepEqual(a.humans.getState().population, c.humans.getState().population);
});

test("сохранение и загрузка: люди те же, формат версии 11, предупреждений нет", () => {
  const a = setup();
  const data = capture(a);
  assert.equal(data.version, SAVE_FORMAT_VERSION);
  assert.ok(data.humans);
  const parsed = parseSave(serializeSave(data));
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.data.humans, data.humans);
  assert.deepEqual(parsed.filled, []);
  const b = restoreState(parsed.data);
  assert.deepEqual(b.humans.getState(), a.humans.getState());
});

test("сохранение версии 10 открывается: люди и склонности строятся заново, предупреждение одно", () => {
  const a = setup();
  const old = JSON.parse(serializeSave(capture(a, 1, false)));
  old.version = 10;
  const parsed = parseSave(JSON.stringify(old));
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.filled, ["humans", "landUse"]);
  assert.equal(parsed.data.humans, undefined);
  const b = restoreState(parsed.data);
  assert.deepEqual(b.humans.getState(), a.humans.getState());
});

test("повреждённые люди в сохранении отклоняются с понятным сообщением", () => {
  const a = setup();
  const text = serializeSave(capture(a));
  const mutations: ((h: Record<string, unknown[]>) => void)[] = [
    (h) => h.population.pop(),
    (h) => (h.population[0] = -1),
    (h) => (h.population[0] = 1.5),
    (h) => (h.inclination[0] = 1.5),
    (h) => h.inclination.pop(),
    (h) => h.raw.pop(),
    (h) => (h.funds[0] = -1),
  ];
  for (const mutate of mutations) {
    const broken = JSON.parse(text);
    mutate(broken.humans);
    const r = parseSave(JSON.stringify(broken));
    assert.ok(!r.ok);
    assert.match(r.message, /человечеств/);
  }
  const notObject = JSON.parse(text);
  notObject.humans = 5;
  assert.ok(!parseSave(JSON.stringify(notObject)).ok);
});

test("кнопки «Сохранить» и «Загрузить» возвращают людей и склонности", () => {
  const a = setup(1);
  const b = setup(2);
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
  );
  assert.match(msg, /Сохранено/);
  assert.notDeepEqual(b.humans.getState(), a.humans.getState());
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
  );
  assert.match(res.message, /Загружено/);
  assert.deepEqual(b.humans.getState(), a.humans.getState());
});

test("цвета слоя «Люди»: где людей нет, остаётся карта, где есть, цвет плотности", () => {
  const s = setup();
  const base = cellColor(s.world.terrain[0]);
  assert.deepEqual(peopleLayerColor(base, 0), base);
  assert.notDeepEqual(peopleLayerColor(base, 50000), base);
  assert.notDeepEqual(peopleColor(1000), peopleColor(90000));
  assert.deepEqual(peopleColor(-5), peopleColor(0));
  assert.deepEqual(peopleColor(10 * PEOPLE_MAX), peopleColor(PEOPLE_MAX));
});
