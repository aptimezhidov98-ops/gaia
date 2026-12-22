import { test } from "node:test";
import assert from "node:assert/strict";
import { buildGrid } from "../src/sim/grid.ts";
import { buildTerrain } from "../src/sim/terrain.ts";
import { CALENDAR, CALENDAR_LENGTH, Geology, validateGeologyState, type ZoneKind } from "../src/sim/geology.ts";
import { Climate } from "../src/sim/climate.ts";
import { GameClock, HOURS_PER_YEAR } from "../src/sim/clock.ts";
import { Ocean } from "../src/sim/ocean.ts";
import { Rng } from "../src/sim/random.ts";
import { captureState, MemoryStorage, parseSave, restoreState, serializeSave } from "../src/sim/save.ts";
import { createWorld, DEFAULT_SETTINGS } from "../src/sim/world.ts";
import { doLoad, doSave, SLOT } from "../src/ui/saveLoad.ts";

function fresh() {
  const cells = buildGrid(8);
  const terrain = buildTerrain(cells);
  const original = terrain.map((t) => ({ ...t }));
  const geology = new Geology({ cells, terrain });
  return { cells, terrain, original, geology };
}

function years(g: Geology, from: number, to: number): void {
  for (let y = from; y <= to; y++) g.onTick({ kind: "year", hours: y * HOURS_PER_YEAR });
}

test("зоны: есть все три вида, но зон не большинство ячеек", () => {
  const { cells, geology } = fresh();
  const count: Record<string, number> = { volcanic: 0, fault: 0, slope: 0, none: 0 };
  for (const c of cells) count[geology.zoneOf(c.id) ?? "none"]++;
  assert.ok(count.volcanic > 0 && count.fault > 0 && count.slope > 0);
  assert.ok(count.none > cells.length / 2, "зон не должно быть больше половины карты");
});

test("накопители: стартуют внутри границ, растут и не выходят за единицу", () => {
  const { cells, geology } = fresh();
  for (const c of cells) {
    const a = geology.accumulatorOf(c.id);
    if (geology.zoneOf(c.id) === null) assert.equal(a, 0);
    else assert.ok(a >= 0.1 && a <= 0.7, `старт ${a}`);
  }
  const before = cells.map((c) => geology.accumulatorOf(c.id));
  years(geology, 1, 50);
  let grew = 0;
  for (const c of cells) {
    const a = geology.accumulatorOf(c.id);
    assert.ok(a >= 0 && a <= 1);
    if (geology.zoneOf(c.id) === null) assert.equal(a, 0);
    else if (a > before[c.id]) grew++;
  }
  assert.ok(grew > 0);
  years(geology, 51, 3000);
  for (const c of cells) {
    const z: ZoneKind | null = geology.zoneOf(c.id);
    assert.equal(geology.accumulatorOf(c.id), z === null ? 0 : 1);
  }
});

test("сброс и подталкивание накопителя", () => {
  const { cells, geology } = fresh();
  const id = cells.find((c) => geology.zoneOf(c.id) !== null)!.id;
  geology.addAccumulation(id, 5);
  assert.equal(geology.accumulatorOf(id), 1);
  geology.release(id, 0.5);
  assert.equal(geology.accumulatorOf(id), 0.5);
  geology.release(id);
  assert.equal(geology.accumulatorOf(id), 0);
  geology.addAccumulation(id, -3);
  assert.equal(geology.accumulatorOf(id), 0);
  const none = cells.find((c) => geology.zoneOf(c.id) === null)!.id;
  geology.addAccumulation(none, 1);
  assert.equal(geology.accumulatorOf(none), 0);
});

test("запас недр: есть только на суше, добыча уменьшает, сам не восстанавливается", () => {
  const { cells, terrain, geology } = fresh();
  for (const c of cells) {
    const r = geology.reserveOf(c.id);
    if (terrain[c.id].landShare > 0) assert.ok(r > 0 && r <= 100, `запас ${r}`);
    else assert.equal(r, 0);
  }
  const id = cells.find((c) => geology.reserveOf(c.id) > 10)!.id;
  const start = geology.reserveOf(id);
  assert.equal(geology.mine(id, 4), 4);
  assert.equal(geology.reserveOf(id), Math.round((start - 4) * 100) / 100);
  years(geology, 1, 100);
  assert.equal(geology.reserveOf(id), Math.round((start - 4) * 100) / 100);
  assert.equal(geology.mine(id, 1e6), Math.round((start - 4) * 100) / 100);
  assert.equal(geology.reserveOf(id), 0);
  assert.equal(geology.mine(id, 5), 0);
  assert.equal(geology.mine(id, -5), 0);
});

test("календарь: записи срабатывают по порядку и один раз, рельеф меняется", () => {
  const { terrain, original, geology } = fresh();
  years(geology, 1, CALENDAR[0].year - 1);
  assert.equal(geology.calendarApplied, 0);
  assert.deepEqual(terrain.map((t) => t.height), original.map((t) => t.height));
  years(geology, CALENDAR[0].year, CALENDAR[0].year);
  assert.equal(geology.calendarApplied, 1);
  const changed = terrain.filter((t, i) => t.height !== original[i].height).length;
  assert.ok(changed > 0, "высота должна измениться");
  terrain.forEach((t, i) => assert.ok(t.height >= original[i].height));
  const snapshot = terrain.map((t) => t.height);
  years(geology, CALENDAR[0].year + 1, CALENDAR[1].year - 1);
  assert.deepEqual(terrain.map((t) => t.height), snapshot);
  years(geology, CALENDAR[1].year, 5000);
  assert.equal(geology.calendarApplied, CALENDAR_LENGTH);
});

test("календарь не пропускается, если годовой тик пришёл позже срока", () => {
  const { geology } = fresh();
  geology.stepYear(5000);
  assert.equal(geology.calendarApplied, CALENDAR_LENGTH);
});

test("сохранение и восстановление: состояние и рельеф совпадают, дальше всё идёт так же", () => {
  const a = fresh();
  years(a.geology, 1, 750);
  const state = JSON.parse(JSON.stringify(a.geology.getState()));
  assert.ok(validateGeologyState(state, a.cells.length));

  const b = fresh();
  b.geology.restore(state);
  assert.deepEqual(b.geology.getState(), a.geology.getState());
  assert.deepEqual(b.terrain, a.terrain);

  years(a.geology, 751, 2500);
  years(b.geology, 751, 2500);
  assert.deepEqual(b.geology.getState(), a.geology.getState());
  assert.deepEqual(b.terrain, a.terrain);
});

test("восстановление без сохранения возвращает рельеф и состояние к началу", () => {
  const a = fresh();
  const start = a.geology.getState();
  years(a.geology, 1, 800);
  a.geology.mine(a.cells.find((c) => a.geology.reserveOf(c.id) > 5)!.id, 3);
  assert.notDeepEqual(a.terrain, a.original);
  a.geology.restore(undefined);
  assert.deepEqual(a.terrain, a.original);
  assert.deepEqual(a.geology.getState(), start);
});

test("загрузка сохранения с применённым календарём возвращает рельеф в новой карте", () => {
  const a = fresh();
  years(a.geology, 1, 1300);
  const state = a.geology.getState();
  const cells = buildGrid(8);
  const terrain = buildTerrain(cells);
  new Geology({ cells, terrain }, state);
  assert.deepEqual(terrain, a.terrain);
});

test("повреждённая геология отклоняется", () => {
  const { cells, geology } = fresh();
  const s = JSON.parse(JSON.stringify(geology.getState()));
  const n = cells.length;
  for (const bad of [
    { ...s, accumulator: s.accumulator.slice(1) },
    { ...s, accumulator: s.accumulator.map(() => 2) },
    { ...s, reserve: s.reserve.map(() => -1) },
    { ...s, reserve: "много" },
    { ...s, calendarApplied: 1.5 },
    { ...s, calendarApplied: CALENDAR_LENGTH + 1 },
    { ...s, calendarApplied: -1 },
    5,
    null,
  ]) assert.equal(validateGeologyState(bad, n), null);
  assert.ok(validateGeologyState(s, n));
});

// ---------- вместе с остальной игрой: сохранение, кнопки ----------

const startHeights = createWorld().terrain.map((t) => t.height);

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

const heightsOf = (g: { world: { terrain: { height: number }[] } }): number[] => g.world.terrain.map((t) => t.height);

/** Партия, в которой первая запись календаря уже сработала. */
function playedGame(): Game {
  const g = fullGame();
  playYears(g, CALENDAR[0].year + 20);
  assert.ok(g.geology.calendarApplied >= 1);
  assert.notDeepEqual(heightsOf(g), startHeights);
  return g;
}

test("геология сохраняется, и после загрузки мир идёт так же, как без сохранения", () => {
  const g = playedGame();
  const data = captureState(3, DEFAULT_SETTINGS, g.clock, g.rng, g.climate, g.ocean, g.geology);
  const loaded = parseSave(serializeSave(data));
  assert.ok(loaded.ok);
  assert.deepEqual(loaded.data, data);
  assert.deepEqual(loaded.filled, []);

  const restored = restoreState(loaded.data);
  assert.deepEqual(restored.geology.getState(), g.geology.getState());
  assert.deepEqual(heightsOf(restored), heightsOf(g));

  playYears(g, 30);
  playYears(restored, 30);
  assert.deepEqual(restored.geology.getState(), g.geology.getState());
  assert.deepEqual(heightsOf(restored), heightsOf(g));
  assert.deepEqual(restored.ocean.getState(), g.ocean.getState());
});

test("старое сохранение без геологии открывается: геология строится заново, рельеф как в начале", () => {
  const g = playedGame();
  const old = JSON.parse(serializeSave(captureState(3, DEFAULT_SETTINGS, g.clock, g.rng, g.climate, g.ocean)));
  old.version = 3;
  const loaded = parseSave(JSON.stringify(old));
  assert.ok(loaded.ok);
  assert.equal(loaded.data.geology, undefined);
  assert.deepEqual(loaded.filled, ["geology", "hydrology", "soils", "vegetation", "microbes", "animals", "humans", "landUse"]);

  const restored = restoreState(loaded.data);
  const fresh = new Geology(createWorld());
  assert.deepEqual(restored.geology.getState(), fresh.getState());
  assert.deepEqual(heightsOf(restored), startHeights);
});

test("повреждённая геология в сохранении отклоняется с понятным сообщением", () => {
  const g = playedGame();
  const data = JSON.parse(serializeSave(captureState(3, DEFAULT_SETTINGS, g.clock, g.rng, g.climate, g.ocean, g.geology)));
  const broken = [
    { ...data, geology: { ...data.geology, accumulator: data.geology.accumulator.slice(1) } },
    { ...data, geology: { ...data.geology, reserve: data.geology.reserve.map(() => 500) } },
    { ...data, geology: { ...data.geology, calendarApplied: 99 } },
    { ...data, geology: 5 },
  ];
  for (const b of broken) {
    const loaded = parseSave(JSON.stringify(b));
    assert.equal(loaded.ok, false);
    if (!loaded.ok) assert.match(loaded.message, /геолог/);
  }
});

test("кнопки: загрузка возвращает геологию и рельеф на место, объекты остаются теми же", () => {
  const storage = new MemoryStorage();
  const a = playedGame();
  assert.match(doSave(storage, 3, DEFAULT_SETTINGS, a.clock, a.rng, a.climate, a.ocean, a.geology), /^Сохранено/);

  const b = fullGame();
  const result = doLoad(storage, DEFAULT_SETTINGS, b.clock, b.rng, b.climate, b.ocean, b.geology);
  assert.match(result.message, /^Загружено/);
  assert.deepEqual(b.geology.getState(), a.geology.getState());
  assert.deepEqual(heightsOf(b), heightsOf(a));
});

test("кнопки: загрузка старого сохранения без геологии возвращает рельеф и накопители к началу", () => {
  const storage = new MemoryStorage();
  const empty = fullGame();
  const old = JSON.parse(serializeSave(captureState(3, DEFAULT_SETTINGS, empty.clock, empty.rng, empty.climate, empty.ocean)));
  old.version = 3;
  storage.set(SLOT, JSON.stringify(old));

  const g = playedGame();
  const result = doLoad(storage, DEFAULT_SETTINGS, g.clock, g.rng, g.climate, g.ocean, g.geology);
  assert.match(result.message, /заполнены по умолчанию/);
  assert.deepEqual(heightsOf(g), startHeights);
  assert.deepEqual(g.geology.getState(), new Geology(createWorld()).getState());
});
