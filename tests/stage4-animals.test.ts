// Этап 4, кусок 3: животные, популяции и пищевые цепочки («Животный мир», п. 2-4, 6, 8, 12).
import test from "node:test";
import assert from "node:assert/strict";
import { createWorld, DEFAULT_SETTINGS } from "../src/sim/world.ts";
import { GameClock, HOURS_PER_MONTH, MONTHS_PER_YEAR, type Tick } from "../src/sim/clock.ts";
import { Climate } from "../src/sim/climate.ts";
import { Geology } from "../src/sim/geology.ts";
import { Ocean } from "../src/sim/ocean.ts";
import { Rng } from "../src/sim/random.ts";
import { Soils } from "../src/sim/soils.ts";
import { Hydrology } from "../src/sim/hydrology.ts";
import { Vegetation } from "../src/sim/vegetation.ts";
import { Microbes } from "../src/sim/microbes.ts";
import { Animals } from "../src/sim/animals.ts";
import { BIRD, FISH, GROUPS, GROUP_COUNT, INSECT, LARGE, PREDATOR, SMALL } from "../src/sim/animalsData.ts";
import {
  captureState,
  MemoryStorage,
  parseSave,
  restoreState,
  SAVE_FORMAT_VERSION,
  serializeSave,
} from "../src/sim/save.ts";
import { doLoad, doSave } from "../src/ui/saveLoad.ts";
import { animalColor, animalLayerColor, cellColor } from "../src/render/palette.ts";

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
  const animals = new Animals(world, climate, hydrology, ocean, vegetation, microbes);
  return { world, clock, rng: new Rng(1), climate, geology, ocean, soils, hydrology, vegetation, microbes, animals };
}

/** Тот же порядок, что в main.ts. */
function tickAll(s: Setup, tick: Tick): void {
  s.climate.onTick(tick);
  s.ocean.onTick(tick);
  s.geology.onTick(tick);
  s.hydrology.onTick(tick);
  s.vegetation.onTick(tick);
  s.microbes.onTick(tick);
  s.animals.onTick(tick);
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

const LAND_GROUPS = [LARGE, SMALL, PREDATOR, BIRD, INSECT];

test("старт: числа в границах, наземные группы только на суше", () => {
  const s = setup();
  for (const c of s.world.cells) {
    const t = s.world.terrain[c.id];
    for (let g = 0; g < GROUP_COUNT; g++) {
      const v = s.animals.populationOf(c.id, g);
      assert.ok(Number.isFinite(v) && v >= 0 && v <= 100, `ячейка ${c.id}, группа ${g}: число ${v}`);
      if (t.landShare === 0 && g !== FISH) assert.equal(v, 0, `в море ${c.id} нет наземных животных`);
    }
  }
  // Каждая группа где-то живёт.
  for (let g = 0; g < GROUP_COUNT; g++) {
    const cells = s.world.cells.filter((c) => s.animals.populationOf(c.id, g) >= 1).length;
    assert.ok(cells > 0, `группа «${GROUPS[g].name}» нигде не живёт`);
  }
});

test("травоядных больше там, где больше корма", () => {
  const s = setup();
  const lush = landCells(s).filter((i) => s.vegetation.stageOf(i) >= 2);
  const bare = landCells(s).filter((i) => s.vegetation.stageOf(i) === 0);
  assert.ok(lush.length > 0 && bare.length > 0);
  const eaters = (i: number): number => s.animals.populationOf(i, LARGE) + s.animals.populationOf(i, SMALL);
  assert.ok(mean(lush.map(eaters)) > mean(bare.map(eaters)));
});

test("хищников больше там, где больше добычи", () => {
  const s = setup();
  const land = landCells(s);
  const prey = (i: number): number => s.animals.populationOf(i, LARGE) + 0.6 * s.animals.populationOf(i, SMALL);
  const sorted = land.slice().sort((a, b) => prey(b) - prey(a) || a - b);
  const k = Math.max(3, Math.floor(sorted.length / 10));
  const rich = sorted.slice(0, k).map((i) => s.animals.populationOf(i, PREDATOR));
  const poor = sorted.slice(-k).map((i) => s.animals.populationOf(i, PREDATOR));
  assert.ok(mean(rich) > mean(poor), `у богатых добычей ${mean(rich)}, у бедных ${mean(poor)}`);
});

test("рыбы идут за планктоном", () => {
  const s = setup();
  const sea = waterCells(s).filter((i) => s.world.terrain[i].landShare === 0);
  const sorted = sea.slice().sort((a, b) => s.microbes.planktonOf(b) - s.microbes.planktonOf(a) || a - b);
  const k = Math.max(3, Math.floor(sorted.length / 10));
  const rich = sorted.slice(0, k).map((i) => s.animals.populationOf(i, FISH));
  const poor = sorted.slice(-k).map((i) => s.animals.populationOf(i, FISH));
  assert.ok(mean(rich) > mean(poor), `у богатых планктоном ${mean(rich)}, у бедных ${mean(poor)}`);
});

test("гибель в ячейке: соседи возвращают группы, рыбы не страдают", () => {
  const s = setup();
  const cell = landCells(s).find(
    (i) =>
      s.animals.populationOf(i, SMALL) >= 20 &&
      s.animals.populationOf(i, INSECT) >= 10 &&
      s.world.cells[i].neighbors.some(
        (w) => s.animals.populationOf(w, SMALL) >= 5 && s.animals.populationOf(w, INSECT) >= 5,
      ),
  );
  assert.ok(cell !== undefined, "нужна ячейка с мелкими травоядными, насекомыми и соседями с ними");
  const small0 = s.animals.populationOf(cell, SMALL);
  const insect0 = s.animals.populationOf(cell, INSECT);
  s.animals.disturb(cell, 1);
  for (const g of LAND_GROUPS) assert.equal(s.animals.populationOf(cell, g), 0);
  for (let y = 0; y < 40; y++) s.animals.stepYear();
  assert.ok(s.animals.populationOf(cell, SMALL) >= small0 * 0.6, "мелкие травоядные вернулись");
  assert.ok(s.animals.populationOf(cell, INSECT) >= insect0 * 0.6, "насекомые вернулись");

  // Море и неверные числа ничего не меняют, рыбы при нарушении не страдают.
  const sea = s.world.cells.map((c) => c.id).find((i) => s.world.terrain[i].landShare === 0);
  assert.ok(sea !== undefined);
  const snapshot = s.animals.getState();
  s.animals.disturb(sea, 1);
  s.animals.disturb(cell, Number.NaN);
  s.animals.disturb(cell, -1);
  assert.deepEqual(s.animals.getState(), snapshot);
  const coast = s.world.cells.map((c) => c.id).find(
    (i) => s.world.terrain[i].landShare > 0 && s.world.terrain[i].landShare < 1 && s.animals.populationOf(i, FISH) > 0,
  );
  if (coast !== undefined) {
    const fish = s.animals.populationOf(coast, FISH);
    s.animals.disturb(coast, 1);
    assert.equal(s.animals.populationOf(coast, FISH), fish);
  }
});

test("группа занимает ячейку, только если она есть рядом", () => {
  const s = setup();
  const target = landCells(s).find(
    (i) =>
      s.animals.populationOf(i, LARGE) >= 5 &&
      s.world.cells[i].neighbors.some((w) => s.world.terrain[w].landShare > 0 && s.animals.populationOf(w, LARGE) >= 1),
  );
  assert.ok(target !== undefined);
  const base = s.animals.getState();
  const stripped = (cells: number[]) => {
    const st = { pop: base.pop.slice() };
    for (const c of cells) st.pop[c * GROUP_COUNT + LARGE] = 0;
    return st;
  };
  // Пропала только в одной ячейке, у соседей есть: возвращается.
  s.animals.restore(stripped([target]));
  s.animals.stepYear();
  assert.ok(s.animals.populationOf(target, LARGE) > 0, "пришла от соседа");
  // Пропала в ячейке и у всех соседей: прийти неоткуда.
  s.animals.restore(stripped([target, ...s.world.cells[target].neighbors]));
  s.animals.stepYear();
  assert.equal(s.animals.populationOf(target, LARGE), 0, "без соседей не появляется");
});

test("тот же старт даёт тот же результат", () => {
  const a = setup();
  const b = setup();
  years(a, 30);
  years(b, 30);
  assert.deepEqual(a.animals.getState(), b.animals.getState());
});

test("сохранение и загрузка: животные и ход после загрузки те же", () => {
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
    a.animals,
  );
  assert.equal(data.version, SAVE_FORMAT_VERSION);
  assert.ok(data.animals);
  const parsed = parseSave(serializeSave(data));
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.data.animals, data.animals);
  assert.deepEqual(parsed.filled, []);

  const b = restoreState(parsed.data);
  assert.deepEqual(b.animals.getState(), a.animals.getState());
  years(a, 10);
  const bs: Setup = { ...b, clock: b.clock };
  bs.clock.setSpeed("fast");
  years(bs, 10);
  assert.deepEqual(b.animals.getState(), a.animals.getState());
  assert.deepEqual(b.vegetation.getState(), a.vegetation.getState());
  assert.deepEqual(b.microbes.getState(), a.microbes.getState());
});

test("старое сохранение открывается: животные строятся заново", () => {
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
    a.microbes,
  );
  const old = JSON.parse(serializeSave(data));
  old.version = 8;
  const parsed = parseSave(JSON.stringify(old));
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.filled, ["animals", "humans", "landUse"]);
  assert.equal(parsed.data.animals, undefined);
  const b = restoreState(parsed.data);
  const land = b.world.cells.map((c) => c.id).filter((i) => b.world.terrain[i].landShare > 0);
  assert.ok(land.some((i) => b.animals.populationOf(i, SMALL) > 0));
  assert.ok(b.animals.getState().pop.every((v) => v >= 0 && v <= 100));
});

test("повреждённые животные в сохранении отклоняются с понятным сообщением", () => {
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
    a.animals,
  );
  const broken = JSON.parse(serializeSave(data));
  broken.animals.pop = broken.animals.pop.slice(1);
  const r1 = parseSave(JSON.stringify(broken));
  assert.ok(!r1.ok);
  assert.match(r1.message, /животн/);
  const broken2 = JSON.parse(serializeSave(data));
  broken2.animals.pop[0] = 101;
  assert.ok(!parseSave(JSON.stringify(broken2)).ok);
  const broken3 = JSON.parse(serializeSave(data));
  broken3.animals.pop[3] = -1;
  assert.ok(!parseSave(JSON.stringify(broken3)).ok);
  const broken4 = JSON.parse(serializeSave(data));
  broken4.animals = 5;
  assert.ok(!parseSave(JSON.stringify(broken4)).ok);
});

test("кнопки «Сохранить» и «Загрузить» возвращают животных", () => {
  const s = setup();
  const storage = new MemoryStorage();
  years(s, 5);
  const saved = s.animals.getState();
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
    s.animals,
  );
  assert.match(msg, /Сохранено/);
  for (const i of landCells(s)) s.animals.disturb(i, 1);
  assert.notDeepEqual(s.animals.getState(), saved);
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
    s.animals,
  );
  assert.match(res.message, /Загружено/);
  assert.deepEqual(s.animals.getState(), saved);
});

test("цвета слоя «Животные»: где группы нет, остаётся карта, где много, цвет плотности", () => {
  const s = setup();
  const base = cellColor(s.world.terrain[0]);
  assert.deepEqual(animalLayerColor(base, 0), base);
  assert.notDeepEqual(animalLayerColor(base, 80), base);
  assert.notDeepEqual(animalColor(5), animalColor(95));
  assert.deepEqual(animalColor(-5), animalColor(0));
  assert.deepEqual(animalColor(500), animalColor(100));
});

test("150 лет без игрока: численности в границах, группы не вымирают и не взрываются", () => {
  const s = setup();
  const land = landCells(s);
  const water = waterCells(s);
  const groupMean = (g: number): number =>
    mean((g === FISH ? water : land).map((i) => s.animals.populationOf(i, g)));
  const start = GROUPS.map((_, g) => groupMean(g));
  years(s, 150);
  const st = s.animals.getState();
  assert.ok(st.pop.every((v) => Number.isFinite(v) && v >= 0 && v <= 100));
  for (let g = 0; g < GROUP_COUNT; g++) {
    const cells = s.world.cells.filter((c) => s.animals.populationOf(c.id, g) >= 1).length;
    assert.ok(cells > 0, `группа «${GROUPS[g].name}» вымерла`);
    const end = groupMean(g);
    assert.ok(Math.abs(end - start[g]) <= start[g] * 0.4 + 1, `«${GROUPS[g].name}»: было ${start[g]}, стало ${end}`);
  }
});
