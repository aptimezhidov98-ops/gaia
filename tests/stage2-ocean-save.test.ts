import { test } from "node:test";
import assert from "node:assert/strict";
import { Climate } from "../src/sim/climate.ts";
import { GameClock, HOURS_PER_MONTH } from "../src/sim/clock.ts";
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
import { createWorld, DEFAULT_SETTINGS } from "../src/sim/world.ts";
import { doLoad, doSave, SLOT } from "../src/ui/saveLoad.ts";

const originalLand = createWorld().terrain.map((t) => t.landShare);

function setup() {
  const world = createWorld();
  const climate = new Climate(world);
  const ocean = new Ocean(world, climate);
  const clock = new GameClock();
  clock.setSpeed("fast");
  const rng = new Rng(7);
  return { world, climate, ocean, clock, rng };
}
type Game = ReturnType<typeof setup>;

function months(g: Game, count: number): void {
  for (let m = 0; m < count; m++) {
    for (const tick of g.clock.advanceHours(HOURS_PER_MONTH)) {
      g.climate.onTick(tick);
      g.ocean.onTick(tick);
    }
  }
}

/** Партия с потеплением, ослабленным течением и уже ушедшей частью суши. */
function playedGame(): Game {
  const g = setup();
  g.climate.addGreenhouse(3);
  g.ocean.addStrength(0, -30);
  g.ocean.addMelt(0.02);
  months(g, 12 * 25 + 5);
  return g;
}

const landOf = (g: Game): number[] => g.world.terrain.map((t) => t.landShare);

test("океан сохраняется, и после загрузки мир идёт так же, как без сохранения", () => {
  const g = playedGame();
  const data = captureState(7, DEFAULT_SETTINGS, g.clock, g.rng, g.climate, g.ocean);
  const loaded = parseSave(serializeSave(data));
  assert.ok(loaded.ok);
  assert.deepEqual(loaded.data, data);
  assert.deepEqual(loaded.filled, []);

  const restored = restoreState(loaded.data);
  assert.deepEqual(restored.ocean.getState(), g.ocean.getState());
  assert.deepEqual(restored.world.terrain.map((t) => t.landShare), landOf(g));
  assert.notDeepEqual(landOf(g), originalLand, "к этому моменту часть суши должна уйти");

  months(g, 12 * 10);
  months(
    { world: restored.world, climate: restored.climate, ocean: restored.ocean, clock: restored.clock, rng: restored.rng },
    12 * 10,
  );
  assert.deepEqual(restored.ocean.getState(), g.ocean.getState());
  assert.deepEqual(restored.climate.getState(), g.climate.getState());
  assert.deepEqual(restored.world.terrain.map((t) => t.landShare), landOf(g));
  assert.deepEqual(restored.ocean.forcingT, g.ocean.forcingT);
});

test("старое сохранение без океана открывается: океан строится заново, суша как в начале", () => {
  const g = playedGame();
  const v2 = JSON.parse(serializeSave(captureState(7, DEFAULT_SETTINGS, g.clock, g.rng, g.climate)));
  v2.version = 2;
  const loaded = parseSave(JSON.stringify(v2));
  assert.ok(loaded.ok);
  assert.equal(loaded.data.version, SAVE_FORMAT_VERSION);
  assert.equal(loaded.data.ocean, undefined);
  assert.deepEqual(loaded.filled, ["ocean", "geology", "hydrology", "soils", "vegetation", "microbes", "animals", "humans", "landUse"]);

  const restored = restoreState(loaded.data);
  restored.ocean.currents.forEach((c) => assert.equal(restored.ocean.strengthOf(c.id), c.norm));
  assert.equal(restored.ocean.seaLevel, 0);
  assert.deepEqual(restored.world.terrain.map((t) => t.landShare), originalLand);

  const v1 = parseSave(JSON.stringify({ version: 1, clock: { hours: 5 * HOURS_PER_MONTH, speed: "pause" } }));
  assert.ok(v1.ok);
  assert.ok(v1.filled.includes("ocean") && v1.filled.includes("climate"));
});

test("повреждённый океан в сохранении отклоняется с понятным сообщением", () => {
  const g = playedGame();
  const data = JSON.parse(serializeSave(captureState(7, DEFAULT_SETTINGS, g.clock, g.rng, g.climate, g.ocean)));
  const broken = [
    { ...data, ocean: { ...data.ocean, seaT: data.ocean.seaT.slice(1) } },
    { ...data, ocean: { ...data.ocean, strength: [...data.ocean.strength.slice(1), 250] } },
    { ...data, ocean: { ...data.ocean, strength: data.ocean.strength.slice(1) } },
    { ...data, ocean: { ...data.ocean, landShare: data.ocean.landShare.map(() => 2) } },
    { ...data, ocean: { ...data.ocean, deepHeat: "глубоко" } },
    { ...data, ocean: { ...data.ocean, meltPending: -1 } },
    { ...data, ocean: { ...data.ocean, yearCount: 1.5 } },
    { ...data, ocean: 5 },
  ];
  for (const b of broken) {
    const loaded = parseSave(JSON.stringify(b));
    assert.equal(loaded.ok, false);
    if (!loaded.ok) assert.match(loaded.message, /океан/);
  }
});

test("кнопки: загрузка возвращает океан и сушу на место, объекты остаются теми же", () => {
  const storage = new MemoryStorage();
  const a = playedGame();
  assert.match(doSave(storage, 7, DEFAULT_SETTINGS, a.clock, a.rng, a.climate, a.ocean), /^Сохранено/);
  const savedState = a.ocean.getState();
  const savedLand = landOf(a);

  // Другая партия: идёт дальше и ломает всё, что можно.
  const b = setup();
  b.climate.addGreenhouse(-2);
  b.ocean.addStrength(3, -80);
  months(b, 12 * 3);
  const result = doLoad(storage, DEFAULT_SETTINGS, b.clock, b.rng, b.climate, b.ocean);
  assert.match(result.message, /^Загружено/);
  assert.deepEqual(b.ocean.getState(), savedState);
  assert.deepEqual(landOf(b), savedLand);
  assert.deepEqual(b.climate.getState(), a.climate.getState());
  assert.deepEqual(b.ocean.forcingT, a.ocean.forcingT);
  assert.deepEqual(b.climate.localForcingT, a.climate.localForcingT);
});

test("кнопки: загрузка старого сохранения без океана возвращает сушу и течения к началу", () => {
  const storage = new MemoryStorage();
  const old = JSON.parse(serializeSave(captureState(7, DEFAULT_SETTINGS, new GameClock(), new Rng(7))));
  old.version = 2;
  storage.set(SLOT, JSON.stringify(old));

  const g = playedGame();
  assert.notDeepEqual(landOf(g), originalLand);
  const result = doLoad(storage, DEFAULT_SETTINGS, g.clock, g.rng, g.climate, g.ocean);
  assert.match(result.message, /заполнены по умолчанию/);
  assert.deepEqual(landOf(g), originalLand);
  assert.equal(g.ocean.seaLevel, 0);
  g.ocean.currents.forEach((c) => assert.equal(g.ocean.strengthOf(c.id), c.norm));
});
