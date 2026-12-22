// Этап 4, кусок 4: животные, расселение, барьеры и приспособление к температуре
// («Животный мир», п. 5 и 7; «План прототипа ядра», п. 6).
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
import { BIRD, FISH, GROUPS, GROUP_COUNT, INSECT, LARGE, SMALL } from "../src/sim/animalsData.ts";
import { captureState, parseSave, restoreState, SAVE_FORMAT_VERSION, serializeSave } from "../src/sim/save.ts";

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

function years(s: Setup, count: number): void {
  for (let m = 0; m < count * MONTHS_PER_YEAR; m++) {
    for (const tick of s.clock.advanceHours(HOURS_PER_MONTH)) tickAll(s, tick);
  }
}

const landCells = (s: Setup): number[] =>
  s.world.cells.map((c) => c.id).filter((i) => s.world.terrain[i].landShare > 0);

const mean = (values: number[]): number => values.reduce((a, b) => a + b, 0) / values.length;

test("старт: сдвиги температуры нулевые", () => {
  const s = setup();
  assert.ok(s.animals.getState().shift!.every((v) => v === 0));
});

test("барьеры: птицы свободны, горы замедляют наземных сильнее, чем насекомых", () => {
  const s = setup();
  const highest = landCells(s).sort((a, b) => s.world.terrain[b].height - s.world.terrain[a].height || a - b)[0];
  assert.ok(s.world.terrain[highest].height >= 2000, "на карте есть горы");
  assert.equal(s.animals.passabilityOf(highest, BIRD), 1);
  const large = s.animals.passabilityOf(highest, LARGE);
  const insect = s.animals.passabilityOf(highest, INSECT);
  assert.ok(large < 0.6, `крупные травоядные в горах: ${large}`);
  assert.ok(large < insect && insect < 1, `насекомые в горах: ${insect}`);
  assert.ok(large >= 0.1 - 1e-9, "барьер замедляет, а не закрывает");
});

test("рыбы ходят только по воде: на сухую сушу проходимость 0, наземным в море тоже 0", () => {
  const s = setup();
  const dry = landCells(s).find(
    (i) => s.world.terrain[i].landShare === 1 && !s.hydrology.isRiver(i) && s.hydrology.lakeOf(i) <= 200,
  );
  assert.ok(dry !== undefined);
  assert.equal(s.animals.passabilityOf(dry, FISH), 0);
  const sea = s.world.cells.map((c) => c.id).find((i) => s.world.terrain[i].landShare === 0);
  assert.ok(sea !== undefined);
  assert.equal(s.animals.passabilityOf(sea, FISH), 1);
  assert.equal(s.animals.passabilityOf(sea, LARGE), 0);
  assert.equal(s.animals.passabilityOf(sea, BIRD), 0);
});

test("рыбы за десятки лет не выходят на сушу без воды", () => {
  const s = setup();
  years(s, 40);
  for (const i of landCells(s)) {
    if (s.world.terrain[i].landShare === 1 && !s.hydrology.isRiver(i) && s.hydrology.lakeOf(i) <= 200) {
      assert.equal(s.animals.populationOf(i, FISH), 0, `рыбы на суше в ячейке ${i}`);
    }
  }
});

test("расселение: излишек переселяется к соседу со свободным кормом", () => {
  const s = setup();
  let from: number | undefined;
  let to: number | undefined;
  for (const c of landCells(s)) {
    if (s.animals.populationOf(c, LARGE) < 10) continue;
    const w = s.world.cells[c].neighbors.find(
      (x) =>
        s.world.terrain[x].landShare > 0 &&
        s.animals.populationOf(x, LARGE) >= 10 &&
        s.animals.passabilityOf(x, LARGE) === 1,
    );
    if (w !== undefined) {
      from = c;
      to = w;
      break;
    }
  }
  assert.ok(from !== undefined && to !== undefined, "нужна пара соседних ячеек с крупными травоядными");
  const st = s.animals.getState();
  st.pop[from * GROUP_COUNT + LARGE] = 100;
  st.pop[to * GROUP_COUNT + LARGE] = 0;
  s.animals.restore(st);
  s.animals.stepYear();
  // Одно заселение даёт не больше SEED_START * распространение (0.6); больше может дать только расселение.
  assert.ok(s.animals.populationOf(to, LARGE) > 0.7, `у соседа ${s.animals.populationOf(to, LARGE)}`);
});

test("приспособление: сдвиг тянется к местной температуре и не выходит за предел вида", () => {
  const s = setup();
  years(s, 100);
  const st = s.animals.getState();
  const rec = s.climate.getState();
  const annual = (i: number): number => {
    let t = 0;
    for (let m = 0; m < MONTHS_PER_YEAR; m++) t += rec.recT[i * MONTHS_PER_YEAR + m];
    return t / MONTHS_PER_YEAR;
  };
  for (let g = 0; g < GROUP_COUNT; g++) {
    for (let i = 0; i < s.world.cells.length; i++) {
      const v = st.shift![i * GROUP_COUNT + g];
      assert.ok(Math.abs(v) <= GROUPS[g].adaptMax + 1e-9, `группа ${g}, ячейка ${i}: сдвиг ${v}`);
    }
  }
  const opt = GROUPS[SMALL].tOpt;
  const cold: number[] = [];
  const hot: number[] = [];
  for (const i of landCells(s)) {
    if (s.animals.populationOf(i, SMALL) < 1) continue;
    const t = annual(i);
    const v = st.shift![i * GROUP_COUNT + SMALL];
    if (t < opt - 5) cold.push(v);
    else if (t > opt + 5) hot.push(v);
  }
  assert.ok(cold.length > 0, "нужны холодные ячейки с мелкими травоядными");
  assert.ok(mean(cold) < 0, `в холоде сдвиг должен быть отрицательным, а он ${mean(cold)}`);
  if (hot.length > 0) assert.ok(mean(hot) > 0, `в жаре сдвиг должен быть положительным, а он ${mean(hot)}`);
});

test("тот же старт даёт то же расселение и приспособление", () => {
  const a = setup();
  const b = setup();
  years(a, 40);
  years(b, 40);
  assert.deepEqual(a.animals.getState(), b.animals.getState());
});

test("сохранение и загрузка: сдвиги сохраняются, ход после загрузки тот же", () => {
  const a = setup();
  years(a, 30);
  const data = captureState(
    1, DEFAULT_SETTINGS, a.clock, a.rng, a.climate, a.ocean, a.geology, a.hydrology, a.soils, a.vegetation, a.microbes, a.animals,
  );
  assert.equal(data.version, SAVE_FORMAT_VERSION);
  assert.ok(data.animals?.shift?.some((v) => v !== 0), "после 30 лет есть ненулевые сдвиги");
  const parsed = parseSave(serializeSave(data));
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.data.animals, data.animals);
  const b = restoreState(parsed.data);
  assert.deepEqual(b.animals.getState(), a.animals.getState());
  years(a, 10);
  const bs: Setup = { ...b, clock: b.clock };
  bs.clock.setSpeed("fast");
  years(bs, 10);
  assert.deepEqual(b.animals.getState(), a.animals.getState());
});

test("сохранение версии 9 без сдвигов открывается: сдвиги нулевые, предупреждения нет", () => {
  const a = setup();
  years(a, 3);
  const data = captureState(
    1, DEFAULT_SETTINGS, a.clock, a.rng, a.climate, a.ocean, a.geology, a.hydrology, a.soils, a.vegetation, a.microbes, a.animals,
  );
  const old = JSON.parse(serializeSave(data));
  old.version = 9;
  delete old.animals.shift;
  const parsed = parseSave(JSON.stringify(old));
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.filled, ["humans", "landUse"]);
  const b = restoreState(parsed.data);
  assert.ok(b.animals.getState().shift!.every((v) => v === 0));
  assert.deepEqual(b.animals.getState().pop, a.animals.getState().pop);
});

test("повреждённые сдвиги в сохранении отклоняются", () => {
  const a = setup();
  const data = captureState(
    1, DEFAULT_SETTINGS, a.clock, a.rng, a.climate, a.ocean, a.geology, a.hydrology, a.soils, a.vegetation, a.microbes, a.animals,
  );
  const wrongLength = JSON.parse(serializeSave(data));
  wrongLength.animals.shift = wrongLength.animals.shift.slice(1);
  assert.ok(!parseSave(JSON.stringify(wrongLength)).ok);
  const tooBig = JSON.parse(serializeSave(data));
  tooBig.animals.shift[0] = 50;
  assert.ok(!parseSave(JSON.stringify(tooBig)).ok);
  const notArray = JSON.parse(serializeSave(data));
  notArray.animals.shift = 5;
  assert.ok(!parseSave(JSON.stringify(notArray)).ok);
});
