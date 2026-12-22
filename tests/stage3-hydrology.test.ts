import { test } from "node:test";
import assert from "node:assert/strict";
import { Climate } from "../src/sim/climate.ts";
import { GameClock, HOURS_PER_MONTH } from "../src/sim/clock.ts";
import { Hydrology, validateHydrologyState } from "../src/sim/hydrology.ts";
import { Ocean } from "../src/sim/ocean.ts";
import { Rng } from "../src/sim/random.ts";
import {
  captureState,
  MemoryStorage,
  parseSave,
  restoreState,
  serializeSave,
  SAVE_FORMAT_VERSION,
} from "../src/sim/save.ts";
import { Soils } from "../src/sim/soils.ts";
import { createWorld, DEFAULT_SETTINGS } from "../src/sim/world.ts";
import { doLoad, doSave } from "../src/ui/saveLoad.ts";

function setup(withSoils = false) {
  const world = createWorld();
  const climate = new Climate(world);
  const ocean = new Ocean(world, climate);
  // В игре вода берёт проницаемость у почв; в большинстве проверок она одна для всех ячеек.
  const soils = withSoils ? new Soils(world, climate) : undefined;
  const hydrology = new Hydrology(world, climate, ocean, undefined, soils?.permeability);  const clock = new GameClock();
  clock.setSpeed("fast");
  const rng = new Rng(7);
  return { world, climate, ocean, hydrology, soils, clock, rng };}
type Game = ReturnType<typeof setup>;

function months(g: Game, count: number): void {
  for (let m = 0; m < count; m++) {
    for (const tick of g.clock.advanceHours(HOURS_PER_MONTH)) {
      g.climate.onTick(tick);
      g.ocean.onTick(tick);
      g.hydrology.onTick(tick);
    }
  }
}

const landCells = (g: Game): number[] =>
  g.world.terrain.map((t, i) => (t.landShare > 0 ? i : -1)).filter((i) => i >= 0);

const sum = (a: number[]): number => a.reduce((x, y) => x + y, 0);

test("начало партии: реки и лёд есть, но не везде, всё в границах", () => {
  const g = setup();
  const land = landCells(g);
  assert.ok(g.hydrology.riverCount > 0, "реки должны быть");
  assert.ok(g.hydrology.riverCount < land.length * 0.4, "рек не больше 40% суши");
  assert.ok(g.hydrology.totalIce > 0, "лёд должен быть");
  assert.ok(g.hydrology.glaciers().length > 0);
  assert.ok(validateHydrologyState(g.hydrology.getState(), g.world.cells.length));
  // В море воды этого модуля нет.
  g.world.terrain.forEach((t, i) => {
    if (t.landShare === 0) {
      assert.equal(g.hydrology.isRiver(i), false);
      assert.equal(g.hydrology.iceOf(i), 0);
      assert.equal(g.hydrology.lakeOf(i), 0);
    }
  });
});

test("направление стока: вода идёт к соседу ниже, цепочка кончается морем или впадиной", () => {
  const g = setup();
  const n = g.world.cells.length;
  for (const i of landCells(g)) {
    const d = g.hydrology.directionOf(i);
    if (d === -1) continue;
    assert.ok(g.world.cells[i].neighbors.includes(d));
    assert.ok(g.world.terrain[d].height < g.world.terrain[i].height);
    let cur = i;
    for (let step = 0; step <= n; step++) {
      const next = g.hydrology.directionOf(cur);
      if (next === -1 || g.world.terrain[next].landShare === 0) break;
      cur = next;
      assert.ok(step < n, "цепочка не должна ходить по кругу");
    }
  }
});

test("без игрока 30 лет: реки не мигают, лёд и уровень моря на месте", () => {
  const g = setup();
  const riversStart = g.hydrology.riverCount;
  const iceStart = g.hydrology.totalIce;
  const seaStart = g.ocean.seaLevel;
  let flips = 0;
  let before = g.hydrology.getState().river;
  for (let m = 0; m < 12 * 30; m++) {
    months(g, 1);
    const after = g.hydrology.getState().river;
    for (let i = 0; i < after.length; i++) if (after[i] !== before[i]) flips++;
    before = after;
  }
  assert.ok(flips <= riversStart, `за 30 лет русла сменились ${flips} раз`);
  assert.ok(g.hydrology.riverCount > riversStart * 0.8 && g.hydrology.riverCount < riversStart * 1.2);
  assert.ok(Math.abs(g.hydrology.totalIce / iceStart - 1) < 0.02, "запас льда не должен уходить");
  assert.ok(Math.abs(g.ocean.seaLevel - seaStart) < 0.05, "без игрока лёд уровень моря не двигает");
  assert.ok(validateHydrologyState(g.hydrology.getState(), g.world.cells.length));
});

test("потепление топит лёд, и уровень моря растёт", () => {
  const g = setup();
  const iceStart = g.hydrology.totalIce;
  g.climate.addGreenhouse(4);
  months(g, 12 * 20);
  assert.ok(g.hydrology.totalIce < iceStart * 0.95, "лёд должен убывать");
  assert.ok(g.ocean.seaLevel > 1, "растаявший лёд поднимает море");
});

test("засуха: реки и озёра пересыхают, подземные воды держатся дольше", () => {
  const g = setup();
  const n = g.world.cells.length;
  const start = g.hydrology.getState();
  const lakeStart = sum(start.lake);
  const groundStart = sum(start.ground);
  const riversStart = g.hydrology.riverCount;
  assert.ok(lakeStart > 0 && groundStart > 0);

  const norm = g.climate.getState();
  for (let m = 0; m < 36; m++) {
    const k = (m + 1) % 12;
    const t: number[] = [];
    const h: number[] = [];
    const p: number[] = [];
    for (let i = 0; i < n; i++) {
      t.push(norm.normT[i * 12 + k]);
      h.push(norm.normH[i * 12 + k]);
      p.push(norm.normP[i * 12 + k] * 0.15);
    }
    g.hydrology.stepMonthWith(t, h, p);
  }
  const end = g.hydrology.getState();
  assert.ok(g.hydrology.riverCount < riversStart * 0.6, "реки пересыхают");
  assert.ok(sum(end.lake) < lakeStart * 0.9, "озёра садятся");
  assert.ok(sum(end.ground) < groundStart, "подземные воды убывают");
  assert.ok(sum(end.ground) > groundStart * 0.4, "но медленнее, чем реки");
});

test("рельеф изменился: направление стока пересчитывается на годовом шаге", () => {
  const g = setup();
  const i = landCells(g).find((c) => g.hydrology.directionOf(c) >= 0 && g.hydrology.isRiver(c));
  assert.ok(i !== undefined);
  const d = g.hydrology.directionOf(i);
  g.world.terrain[d].height = g.world.terrain[i].height + 500;
  assert.equal(g.hydrology.directionOf(i), d, "между годовыми шагами направление не меняется");
  g.hydrology.stepYear();
  assert.notEqual(g.hydrology.directionOf(i), d);
});

test("ледники: группы соседних ячеек со льдом, запасы сходятся с общим льдом", () => {
  const g = setup();
  const glaciers = g.hydrology.glaciers();
  assert.ok(glaciers.length > 0);
  assert.ok(Math.abs(sum(glaciers.map((x) => x.stock)) - g.hydrology.totalIce) < 1);
  const all = glaciers.flatMap((x) => x.cells);
  assert.equal(new Set(all).size, all.length, "ячейка входит только в один ледник");
  for (const gl of glaciers) {
    gl.cells.forEach((c) => assert.ok(g.hydrology.iceOf(c) > 0));
  }
});

test("вода сохраняется, и после загрузки мир идёт так же, как без сохранения", () => {
  const g = setup(true);
  g.climate.addGreenhouse(2);
  months(g, 12 * 5 + 3);
  const data = captureState(7, DEFAULT_SETTINGS, g.clock, g.rng, g.climate, g.ocean, undefined, g.hydrology, g.soils);
  const loaded = parseSave(serializeSave(data));
  assert.ok(loaded.ok);
  assert.deepEqual(loaded.data, data);
  assert.deepEqual(loaded.filled, []);
  assert.equal(loaded.data.version, SAVE_FORMAT_VERSION);

  const restored = restoreState(loaded.data);
  assert.deepEqual(restored.hydrology.getState(), g.hydrology.getState());

  months(g, 12 * 5);
  months(
    {
      world: restored.world,
      climate: restored.climate,
      ocean: restored.ocean,
      hydrology: restored.hydrology,
      soils: restored.soils,
      clock: restored.clock,
      rng: restored.rng,
    },
    12 * 5,
  );
  assert.deepEqual(restored.hydrology.getState(), g.hydrology.getState());
  assert.deepEqual(restored.ocean.getState(), g.ocean.getState());
});

test("старое сохранение без воды открывается: вода строится заново", () => {
  const g = setup();
  months(g, 12 * 3);
  const old = JSON.parse(serializeSave(captureState(7, DEFAULT_SETTINGS, g.clock, g.rng, g.climate, g.ocean)));
  old.version = 4;
  const loaded = parseSave(JSON.stringify(old));
  assert.ok(loaded.ok);
  assert.equal(loaded.data.hydrology, undefined);
  assert.deepEqual(loaded.filled, ["hydrology", "soils", "vegetation", "microbes", "animals", "humans", "landUse"]);
  const restored = restoreState(loaded.data);
  assert.ok(restored.hydrology.riverCount > 0);
  assert.ok(validateHydrologyState(restored.hydrology.getState(), restored.world.cells.length));
});

test("повреждённая вода в сохранении отклоняется с понятным сообщением", () => {
  const g = setup();
  const data = JSON.parse(
    serializeSave(captureState(7, DEFAULT_SETTINGS, g.clock, g.rng, g.climate, g.ocean, undefined, g.hydrology)),
  );
  const h = data.hydrology;
  const broken = [
    { ...data, hydrology: { ...h, snow: h.snow.slice(1) } },
    { ...data, hydrology: { ...h, ice: h.ice.map(() => -1) } },
    { ...data, hydrology: { ...h, river: h.river.map(() => 2) } },
    { ...data, hydrology: { ...h, lake: "озеро" } },
    { ...data, hydrology: { ...h, ground: [...h.ground.slice(1), 1e9] } },
    { ...data, hydrology: 5 },
  ];
  for (const b of broken) {
    const loaded = parseSave(JSON.stringify(b));
    assert.equal(loaded.ok, false);
    if (!loaded.ok) assert.match(loaded.message, /воды/);
  }
});

test("кнопки: загрузка возвращает воду на место, объект остаётся тем же", () => {
  const storage = new MemoryStorage();
  const a = setup();
  a.climate.addGreenhouse(2);
  months(a, 12 * 4);
  assert.match(
    doSave(storage, 7, DEFAULT_SETTINGS, a.clock, a.rng, a.climate, a.ocean, undefined, a.hydrology),
    /^Сохранено/,
  );
  const saved = a.hydrology.getState();

  const b = setup();
  months(b, 12 * 2);
  assert.notDeepEqual(b.hydrology.getState(), saved);
  const result = doLoad(storage, DEFAULT_SETTINGS, b.clock, b.rng, b.climate, b.ocean, undefined, b.hydrology);
  assert.match(result.message, /^Загружено/);
  assert.deepEqual(b.hydrology.getState(), saved);
});
