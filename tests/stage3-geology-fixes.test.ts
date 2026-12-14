import { test } from "node:test";
import assert from "node:assert/strict";
import { buildGrid } from "../src/sim/grid.ts";
import { buildTerrain } from "../src/sim/terrain.ts";
import { CALENDAR, CALENDAR_LENGTH, Geology, validateGeologyState } from "../src/sim/geology.ts";
import { Climate } from "../src/sim/climate.ts";
import { GameClock, HOURS_PER_YEAR } from "../src/sim/clock.ts";
import { Ocean } from "../src/sim/ocean.ts";
import { Rng } from "../src/sim/random.ts";
import { captureState, MemoryStorage, parseSave, restoreState, serializeSave } from "../src/sim/save.ts";
import { createWorld, DEFAULT_SETTINGS } from "../src/sim/world.ts";
import { doLoad, doSave } from "../src/ui/saveLoad.ts";

function fresh() {
  const cells = buildGrid(8);
  const terrain = buildTerrain(cells);
  const original = terrain.map((t) => ({ ...t }));
  const geology = new Geology({ cells, terrain });
  return { cells, terrain, original, geology };
}

// ---------- 1. тип поверхности не зависит от порядка загрузки и от затопления ----------

test("тип поверхности и высота после календаря не зависят от текущей доли суши", () => {
  // Эталон: мир, где календарь применён на карте в начале партии.
  const reference = createWorld();
  const startHeights = reference.terrain.map((t) => t.height);
  const saved = { ...new Geology(reference).getState(), calendarApplied: CALENDAR_LENGTH };
  const withCalendar = createWorld();
  new Geology(withCalendar, saved);
  assert.notDeepEqual(withCalendar.terrain.map((t) => t.height), startHeights, "календарь должен менять рельеф");

  // Загрузка: океан уже забрал почти всю сушу, потом геология восстанавливает календарь.
  const world = createWorld();
  const geology = new Geology(world);
  for (const t of world.terrain) if (t.landShare > 0) t.landShare = 0.1;
  geology.restore(saved);

  assert.deepEqual(world.terrain.map((t) => t.height), withCalendar.terrain.map((t) => t.height));
  assert.deepEqual(world.terrain.map((t) => t.surface), withCalendar.terrain.map((t) => t.surface));
});

// ---------- 1. три пути: партия, restoreState, кнопка «Загрузить» ----------

function fullGame() {
  const world = createWorld();
  const climate = new Climate(world);
  const geology = new Geology(world);
  const ocean = new Ocean(world, climate);
  const clock = new GameClock();
  clock.setSpeed("fast");
  const rng = new Rng(3);
  return { world, climate, geology, ocean, clock, rng };
}
type Game = ReturnType<typeof fullGame>;

function playYears(g: Game, count: number): void {
  for (let y = 0; y < count; y++) {
    for (const tick of g.clock.advanceHours(HOURS_PER_YEAR)) {
      g.climate.onTick(tick);
      g.ocean.onTick(tick);
      g.geology.onTick(tick);
    }
  }
}

const relief = (g: { world: { terrain: { height: number; surface: string }[] } }) =>
  g.world.terrain.map((t) => ({ height: t.height, surface: t.surface }));

test("рельеф после подъёма гор одинаков: партия, restoreState и кнопка «Загрузить», даже при высоком море", () => {
  const lastYear = CALENDAR[CALENDAR_LENGTH - 2].year; // третья запись календаря (год 1200)
  const a = fullGame();
  a.ocean.addMelt(10); // море поднимается, низкие берега теряют сушу до записи календаря
  playYears(a, lastYear + 10);
  assert.ok(a.geology.calendarApplied >= CALENDAR_LENGTH - 1);

  const data = captureState(3, DEFAULT_SETTINGS, a.clock, a.rng, a.climate, a.ocean, a.geology);
  const loaded = parseSave(serializeSave(data));
  assert.ok(loaded.ok);

  const viaRestore = restoreState(loaded.data);

  const storage = new MemoryStorage();
  doSave(storage, 3, DEFAULT_SETTINGS, a.clock, a.rng, a.climate, a.ocean, a.geology);
  const viaButton = fullGame();
  doLoad(storage, DEFAULT_SETTINGS, viaButton.clock, viaButton.rng, viaButton.climate, viaButton.ocean, viaButton.geology);

  assert.deepEqual(relief(viaRestore), relief(a));
  assert.deepEqual(relief(viaButton), relief(a));
});

// ---------- 2. защита от NaN ----------

test("NaN не портит состояние геологии, бесконечность упирается в границы", () => {
  const { cells, geology } = fresh();
  const zone = cells.find((c) => geology.zoneOf(c.id) !== null)!.id;
  const land = cells.find((c) => geology.reserveOf(c.id) > 10)!.id;
  const before = geology.getState();

  geology.addAccumulation(zone, NaN);
  geology.release(zone, NaN);
  assert.equal(geology.mine(land, NaN), 0);
  assert.deepEqual(geology.getState(), before);
  assert.ok(validateGeologyState(geology.getState(), cells.length));

  geology.addAccumulation(zone, Infinity);
  assert.equal(geology.accumulatorOf(zone), 1);
  geology.addAccumulation(zone, -Infinity);
  assert.equal(geology.accumulatorOf(zone), 0);
  geology.addAccumulation(zone, 0.5);
  geology.release(zone, Infinity);
  assert.equal(geology.accumulatorOf(zone), 0);

  const reserve = geology.reserveOf(land);
  assert.equal(geology.mine(land, Infinity), reserve);
  assert.equal(geology.reserveOf(land), 0);
  assert.ok(validateGeologyState(geology.getState(), cells.length));
});

// ---------- 3. согласованность состояния при загрузке ----------

test("загрузка очищает накопитель вне зон и запас недр в море, нормальное состояние не меняется", () => {
  const a = fresh();
  const good = a.geology.getState();

  const noZone = a.cells.find((c) => a.geology.zoneOf(c.id) === null)!.id;
  const sea = a.cells.findIndex((_, i) => a.original[i].landShare === 0);
  assert.ok(sea >= 0, "в карте должно быть море");

  const dirty = JSON.parse(JSON.stringify(good));
  dirty.accumulator[noZone] = 0.5;
  dirty.reserve[sea] = 50;
  assert.ok(validateGeologyState(dirty, a.cells.length), "проверка формата такое пропускает");

  // Через конструктор.
  const b = fresh();
  const viaConstructor = new Geology({ cells: b.cells, terrain: b.terrain }, dirty);
  assert.equal(viaConstructor.accumulatorOf(noZone), 0);
  assert.equal(viaConstructor.reserveOf(sea), 0);
  assert.deepEqual(viaConstructor.getState(), good);

  // Через restore.
  const c = fresh();
  c.geology.restore(dirty);
  assert.equal(c.geology.accumulatorOf(noZone), 0);
  assert.equal(c.geology.reserveOf(sea), 0);
  assert.deepEqual(c.geology.getState(), good);

  // Нормальное сохранение остаётся как было.
  const d = fresh();
  d.geology.restore(good);
  assert.deepEqual(d.geology.getState(), good);
});
