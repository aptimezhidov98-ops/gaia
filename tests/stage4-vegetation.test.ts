// Этап 4, кусок 1: растения («Растительный мир», п. 2-3, 5-7, 14; «Почвы», п. 6).
import test from "node:test";
import assert from "node:assert/strict";
import { createWorld, DEFAULT_SETTINGS } from "../src/sim/world.ts";
import { GameClock, HOURS_PER_MONTH, MONTHS_PER_YEAR, type Tick } from "../src/sim/clock.ts";
import { Climate } from "../src/sim/climate.ts";
import { Geology } from "../src/sim/geology.ts";
import { Ocean } from "../src/sim/ocean.ts";
import { Rng } from "../src/sim/random.ts";
import { Soils, type CoverSource } from "../src/sim/soils.ts";
import { Hydrology } from "../src/sim/hydrology.ts";
import { Microbes } from "../src/sim/microbes.ts";
import { STAGE_CAPACITY, STAGE_COUNT, Vegetation } from "../src/sim/vegetation.ts";
import { SPECIES, SPECIES_COUNT } from "../src/sim/vegetationData.ts";
import {
  captureState,
  MemoryStorage,
  parseSave,
  restoreState,
  SAVE_FORMAT_VERSION,
  serializeSave,
} from "../src/sim/save.ts";
import { doLoad, doSave } from "../src/ui/saveLoad.ts";
import { stageColor } from "../src/render/palette.ts";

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
  return { world, clock, rng: new Rng(1), climate, geology, ocean, soils, hydrology, vegetation, microbes };}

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

const countAtLeast = (s: Setup, stage: number): number =>
  landCells(s).filter((i) => s.vegetation.stageOf(i) >= stage).length;

test("старт: у каждой ячейки суши есть стадия и виды, в море покрова нет", () => {
  const s = setup();
  const land = new Set(landCells(s));
  for (const c of s.world.cells) {
    const stage = s.vegetation.stageOf(c.id);
    if (land.has(c.id)) {
      assert.ok(Number.isInteger(stage) && stage >= 0 && stage < STAGE_COUNT, `стадия ячейки ${c.id}`);
      // Голая стадия (лёд, самая сухая пустыня) может быть вовсе без растений, остальные нет.
      if (stage >= 1) assert.ok(s.vegetation.totalOf(c.id) > 0, `в ячейке ${c.id} есть растения`);
    } else {
      assert.equal(stage, -1);
      assert.equal(s.vegetation.totalOf(c.id), 0);
      assert.equal(s.vegetation.protectionOf(c.id), 0);
    }
  }
  // Каждый вид где-то растёт: наземные на суше, морские в воде.
  for (let j = 0; j < SPECIES_COUNT; j++) {
    let cells = 0;
    for (const c of s.world.cells) if (s.vegetation.populationOf(c.id, j) >= 1) cells++;
    assert.ok(cells > 0, `вид «${SPECIES[j].name}» нигде не растёт`);
  }
  // Есть и пустыня, и зрелый лес.
  assert.ok(countAtLeast(s, 4) > 0 && landCells(s).some((i) => s.vegetation.stageOf(i) === 0));
});

test("наземные виды живут только на суше, морские только в воде", () => {
  const s = setup();
  for (const c of s.world.cells) {
    const t = s.world.terrain[c.id];
    for (let j = 0; j < SPECIES_COUNT; j++) {
      const v = s.vegetation.populationOf(c.id, j);
      if (SPECIES[j].habitat === "marine") {
        if (t.landShare === 1) assert.equal(v, 0, `морской вид «${SPECIES[j].name}» на суше`);
      } else if (t.landShare === 0) assert.equal(v, 0, `наземный вид «${SPECIES[j].name}» в море`);
    }
  }
});

test("голая земля в подходящем климате сама доходит до леса", () => {
  const s = setup();
  const cell = landCells(s).find(
    (i) =>
      s.vegetation.stageOf(i) === 4 &&
      s.world.cells[i].neighbors.some((w) => s.vegetation.stageOf(w) === 4),
  );
  assert.ok(cell !== undefined, "нужна ячейка зрелого леса с лесным соседом");
  s.vegetation.disturb(cell, 4);
  assert.equal(s.vegetation.stageOf(cell), 0);
  assert.equal(s.vegetation.ageOf(cell), 0);
  for (let y = 0; y < 10; y++) s.vegetation.stepYear();
  assert.ok(s.vegetation.stageOf(cell) >= 1, "через 10 лет уже есть трава");
  for (let y = 0; y < 120; y++) s.vegetation.stepYear();
  assert.equal(s.vegetation.stageOf(cell), 4, "через 130 лет зрелый лес");
  assert.ok(s.vegetation.totalOf(cell) > 80, "и численность выросла вместе со стадией");
});

test("засуха отводит покров назад", () => {
  const s = setup();
  const forestBefore = countAtLeast(s, 3);
  assert.ok(forestBefore > 10);
  s.climate.localForcingH.fill(-1);
  years(s, 15);
  assert.ok(countAtLeast(s, 3) < forestBefore * 0.5, "леса стало меньше вдвое");
});

test("холод отводит покров назад", () => {
  const s = setup();
  const forestBefore = countAtLeast(s, 3);
  const bareBefore = landCells(s).filter((i) => s.vegetation.stageOf(i) === 0).length;
  s.climate.addGreenhouse(-3);
  years(s, 5);
  assert.ok(countAtLeast(s, 3) < forestBefore, "леса стало меньше");
  const bareAfter = landCells(s).filter((i) => s.vegetation.stageOf(i) === 0).length;
  assert.ok(bareAfter > bareBefore, "голой земли стало больше");
});

test("численность в ячейке ограничена стадией", () => {
  const s = setup();
  years(s, 20);
  for (const i of landCells(s)) {
    const cap = STAGE_CAPACITY[s.vegetation.stageOf(i)];
    assert.ok(s.vegetation.totalOf(i) <= cap + 0.5, `ячейка ${i}: ${s.vegetation.totalOf(i)} при пределе ${cap}`);
  }
  // На голой почве больших деревьев нет.
  const forest = landCells(s).find((i) => s.vegetation.stageOf(i) === 4);
  assert.ok(forest !== undefined);
  s.vegetation.disturb(forest, 4);
  let trees = 0;
  for (let j = 0; j < SPECIES_COUNT; j++) if (SPECIES[j].form === "tree") trees += s.vegetation.populationOf(forest, j);
  assert.ok(trees <= STAGE_CAPACITY[0] + 0.5, `деревьев на голой почве: ${trees}`);
});

test("вид занимает соседнюю ячейку, только если он есть рядом", () => {
  const s = setup();
  const j = SPECIES.findIndex((sp) => sp.id === "meadow_grass");
  // Ячейка, где вид растёт, с соседом по суше, где он тоже растёт.
  const target = landCells(s).find(
    (i) =>
      s.vegetation.populationOf(i, j) >= 5 &&
      s.world.cells[i].neighbors.some((w) => s.world.terrain[w].landShare > 0 && s.vegetation.populationOf(w, j) >= 1),
  );
  assert.ok(target !== undefined);
  const base = s.vegetation.getState();
  const stripped = (cells: number[]) => {
    const st = { ...base, pop: base.pop.slice() };
    for (const c of cells) st.pop[c * SPECIES_COUNT + j] = 0;
    return st;
  };

  // Вид пропал только в одной ячейке, у соседей он есть: возвращается.
  s.vegetation.restore(stripped([target]));
  s.vegetation.stepYear();
  assert.ok(s.vegetation.populationOf(target, j) > 0, "вид пришёл от соседа");

  // Вид пропал в ячейке и у всех соседей: взяться неоткуда.
  const around = [target, ...s.world.cells[target].neighbors];
  s.vegetation.restore(stripped(around));
  s.vegetation.stepYear();
  assert.equal(s.vegetation.populationOf(target, j), 0, "без соседей вид не появляется");
});

test("лучший покров даёт меньший смыв", () => {
  const s = setup();
  const run = (cover: number): number => {
    const source: CoverSource = { protectionOf: () => cover };
    const soils = new Soils(s.world, s.climate);
    soils.setCoverSource(source);
    for (let y = 0; y < 20; y++) soils.stepYear(s.hydrology);
    let sum = 0;
    for (const i of landCells(s)) sum += soils.fertilityOf(i);
    return sum;
  };
  assert.ok(run(0.9) > run(0.05), "с густым покровом плодородие выше, чем с голой землёй");
  // Настоящий покров устроен так же: чем выше стадия, тем лучше защита.
  for (let k = 1; k < STAGE_COUNT; k++) {
    const a = landCells(s).find((i) => s.vegetation.stageOf(i) === k - 1);
    const b = landCells(s).find((i) => s.vegetation.stageOf(i) === k);
    if (a !== undefined && b !== undefined) assert.ok(s.vegetation.protectionOf(b) > s.vegetation.protectionOf(a));
  }
});

function desertRun(drought: boolean): { before: string | null; after: string | null; permBefore: number; permAfter: number } {
  const s = setup();
  const cell = landCells(s).find((i) => s.soils.kindOf(i) === "chernozem");
  assert.ok(cell !== undefined, "нужна ячейка с чернозёмом");
  const before = s.soils.kindOf(cell);
  const permBefore = s.soils.permeability[cell];
  if (drought) s.climate.localForcingH.fill(-1);
  for (let y = 0; y < 45; y++) {
    s.soils.addFertility(cell, -100); // плодородие всё время вычерпывается
    years(s, 1);
  }
  return { before, after: s.soils.kindOf(cell), permBefore, permAfter: s.soils.permeability[cell] };
}

test("опустынивание: долгая сухость, голая земля и бедная почва опускают тип на ступень", () => {
  const dry = desertRun(true);
  assert.equal(dry.before, "chernozem");
  assert.equal(dry.after, "loam");
  assert.notEqual(dry.permAfter, dry.permBefore, "вода видит новую проницаемость");
});

test("без сухости бедная почва тип не меняет", () => {
  const wet = desertRun(false);
  assert.equal(wet.after, "chernozem");
});

test("глина и горная почва не опустыниваются, суглинок идёт в песок", () => {
  const s = setup();
  const clay = landCells(s).find((i) => s.soils.kindOf(i) === "clay");
  const mountain = landCells(s).find((i) => s.soils.kindOf(i) === "mountain");
  const loam = landCells(s).find((i) => s.soils.kindOf(i) === "loam");
  assert.ok(clay !== undefined && mountain !== undefined && loam !== undefined);
  assert.equal(s.soils.desertify(clay), false);
  assert.equal(s.soils.desertify(mountain), false);
  assert.equal(s.soils.kindOf(clay), "clay");
  assert.equal(s.soils.kindOf(mountain), "mountain");
  assert.equal(s.soils.desertify(loam), true);
  assert.equal(s.soils.kindOf(loam), "sand");
  assert.ok(s.soils.fertilityOf(loam) <= s.soils.ceilingOf(loam));
  assert.equal(s.soils.desertify(loam), false, "песок дальше не идёт");
});

test("тот же старт даёт тот же результат", () => {
  const a = setup();
  const b = setup();
  years(a, 30);
  years(b, 30);
  assert.deepEqual(a.vegetation.getState(), b.vegetation.getState());
  assert.deepEqual(a.soils.getState(), b.soils.getState());
});

test("сохранение и загрузка: растительность и ход после загрузки те же", () => {
  const a = setup();
  years(a, 10);
  const data = captureState(1, DEFAULT_SETTINGS, a.clock, a.rng, a.climate, a.ocean, a.geology, a.hydrology, a.soils, a.vegetation, a.microbes);
  assert.equal(data.version, SAVE_FORMAT_VERSION);
  assert.ok(data.vegetation);
  const parsed = parseSave(serializeSave(data));
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.data.vegetation, data.vegetation);
  assert.deepEqual(parsed.filled, []);

  const b = restoreState(parsed.data);
  assert.deepEqual(b.vegetation.getState(), a.vegetation.getState());
  // Почвы читают покров у восстановленной растительности.
  years(a, 10);
  const bs: Setup = { ...b, clock: b.clock };
  bs.clock.setSpeed("fast");
  years(bs, 10);
  assert.deepEqual(b.vegetation.getState(), a.vegetation.getState());
  assert.deepEqual(b.soils.getState(), a.soils.getState());
});

test("старое сохранение открывается: растительность строится заново", () => {
  const a = setup();
  years(a, 3);
  const data = captureState(1, DEFAULT_SETTINGS, a.clock, a.rng, a.climate, a.ocean, a.geology, a.hydrology, a.soils);
  const old = JSON.parse(serializeSave(data));
  old.version = 6;
  const parsed = parseSave(JSON.stringify(old));
  assert.ok(parsed.ok);
  assert.ok(parsed.filled.includes("vegetation"));
  assert.equal(parsed.data.vegetation, undefined);
  const b = restoreState(parsed.data);
  assert.ok(landCells({ ...b } as unknown as Setup).length > 0);
  assert.ok(b.vegetation.totalOf(landCells({ ...b } as unknown as Setup)[0]) > 0);
});

test("повреждённая растительность в сохранении отклоняется с понятным сообщением", () => {
  const a = setup();
  const data = captureState(1, DEFAULT_SETTINGS, a.clock, a.rng, a.climate, a.ocean, a.geology, a.hydrology, a.soils, a.vegetation);
  const broken = JSON.parse(serializeSave(data));
  broken.vegetation.pop = broken.vegetation.pop.slice(1);
  const r1 = parseSave(JSON.stringify(broken));
  assert.ok(!r1.ok);
  assert.match(r1.message, /растительност/);
  const broken2 = JSON.parse(serializeSave(data));
  broken2.vegetation.stage[0] = 9;
  assert.ok(!parseSave(JSON.stringify(broken2)).ok);
  const broken3 = JSON.parse(serializeSave(data));
  broken3.vegetation.pop[5] = -1;
  assert.ok(!parseSave(JSON.stringify(broken3)).ok);
});

test("кнопки «Сохранить» и «Загрузить» возвращают растительность", () => {
  const s = setup();
  const storage = new MemoryStorage();
  years(s, 5);
  const saved = s.vegetation.getState();
  const msg = doSave(storage, 1, DEFAULT_SETTINGS, s.clock, s.rng, s.climate, s.ocean, s.geology, s.hydrology, s.soils, s.vegetation);
  assert.match(msg, /Сохранено/);
  const forest = landCells(s).find((i) => s.vegetation.stageOf(i) === 4);
  assert.ok(forest !== undefined);
  s.vegetation.disturb(forest, 4);
  assert.notDeepEqual(s.vegetation.getState(), saved);
  const res = doLoad(storage, DEFAULT_SETTINGS, s.clock, s.rng, s.climate, s.ocean, s.geology, s.hydrology, s.soils, s.vegetation);
  assert.match(res.message, /Загружено/);
  assert.deepEqual(s.vegetation.getState(), saved);
});

test("цвета стадий различаются", () => {
  const seen = new Set<string>();
  for (let k = 0; k < STAGE_COUNT; k++) seen.add(stageColor(k).join(","));
  assert.equal(seen.size, STAGE_COUNT);
  assert.deepEqual(stageColor(-3), stageColor(0));
  assert.deepEqual(stageColor(99), stageColor(STAGE_COUNT - 1));
});

test("150 лет без игрока: покров и виды в границах, не вымирают и не взрываются", () => {
  const s = setup();
  const start = countAtLeast(s, 3);
  const bare0 = landCells(s).filter((i) => s.vegetation.stageOf(i) === 0).length;
  years(s, 150);
  for (const i of landCells(s)) {
    const cap = STAGE_CAPACITY[s.vegetation.stageOf(i)];
    assert.ok(s.vegetation.totalOf(i) <= cap + 0.5);
  }
  const st = s.vegetation.getState();
  assert.ok(st.pop.every((v) => Number.isFinite(v) && v >= 0 && v <= 100.01));
  for (let j = 0; j < SPECIES_COUNT; j++) {
    let cells = 0;
    for (const c of s.world.cells) if (s.vegetation.populationOf(c.id, j) >= 1) cells++;
    assert.ok(cells > 0, `вид «${SPECIES[j].name}» вымер`);
  }
  const end = countAtLeast(s, 3);
  assert.ok(Math.abs(end - start) <= start * 0.15, `лесов было ${start}, стало ${end}`);
  const bare1 = landCells(s).filter((i) => s.vegetation.stageOf(i) === 0).length;
  assert.ok(Math.abs(bare1 - bare0) <= bare0 * 0.2 + 3);
});
