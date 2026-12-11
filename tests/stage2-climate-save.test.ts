import { test } from "node:test";
import assert from "node:assert/strict";
import { Climate } from "../src/sim/climate.ts";
import { GameClock, HOURS_PER_MONTH, HOURS_PER_YEAR } from "../src/sim/clock.ts";
import {
  captureState,
  MemoryStorage,
  parseSave,
  restoreState,
  serializeSave,
  SAVE_FORMAT_VERSION,
} from "../src/sim/save.ts";
import { Rng } from "../src/sim/random.ts";
import { createWorld, DEFAULT_SETTINGS } from "../src/sim/world.ts";
import { doLoad, doSave, SLOT } from "../src/ui/saveLoad.ts";

const world = createWorld();

function play(climate: Climate, clock: GameClock, hours: number): void {
  clock.setSpeed("fast");
  let left = hours;
  while (left > 0) {
    const step = Math.min(left, HOURS_PER_MONTH);
    for (const t of clock.advanceHours(step)) climate.onTick(t);
    left -= step;
  }
}

function playedGame() {
  const clock = new GameClock();
  const climate = new Climate(world);
  const rng = new Rng(5);
  climate.addGreenhouse(1.5);
  play(climate, clock, 3 * HOURS_PER_YEAR + 5 * HOURS_PER_MONTH);
  return { clock, climate, rng };
}

test("климат сохраняется и после загрузки идёт так же, как без сохранения", () => {
  const { clock, climate, rng } = playedGame();
  const data = captureState(5, DEFAULT_SETTINGS, clock, rng, climate);
  const loaded = parseSave(serializeSave(data));
  assert.ok(loaded.ok);
  assert.deepEqual(loaded.data, data);
  assert.deepEqual(loaded.filled, []);

  const restored = restoreState(loaded.data);
  assert.deepEqual(restored.climate.temperature, climate.temperature);
  play(climate, clock, 6 * HOURS_PER_YEAR);
  play(restored.climate, restored.clock, 6 * HOURS_PER_YEAR);
  assert.deepEqual(restored.climate.getState(), climate.getState());
  assert.deepEqual(restored.climate.precipitation, climate.precipitation);
});

test("старое сохранение без климата загружается: климат строится заново, месяц по времени", () => {
  const loaded = parseSave(JSON.stringify({ version: 1, clock: { hours: 3 * HOURS_PER_MONTH + 10, speed: "pause" } }));
  assert.ok(loaded.ok);
  assert.equal(loaded.data.version, SAVE_FORMAT_VERSION);
  assert.equal(loaded.data.climate, undefined);
  assert.ok(loaded.filled.includes("climate"));
  const restored = restoreState(loaded.data);
  assert.equal(restored.climate.month, 3);
});

test("повреждённый климат в сохранении отклоняется с понятным сообщением", () => {
  const { clock, climate, rng } = playedGame();
  const data = JSON.parse(serializeSave(captureState(5, DEFAULT_SETTINGS, clock, rng, climate)));
  const broken = [
    { ...data, climate: { ...data.climate, normT: [1, 2, 3] } },
    { ...data, climate: { ...data.climate, anomalyT: data.climate.anomalyT.slice(1) } },
    { ...data, climate: { ...data.climate, greenhouse: "много" } },
    { ...data, climate: 5 },
  ];
  for (const b of broken) {
    const loaded = parseSave(JSON.stringify(b));
    assert.equal(loaded.ok, false);
    if (!loaded.ok) assert.match(loaded.message, /климат/);
  }
});

test("кнопки: сохранить и загрузить возвращают климат на место, объект остаётся тем же", () => {
  const storage = new MemoryStorage();
  const a = playedGame();
  assert.match(doSave(storage, 5, DEFAULT_SETTINGS, a.clock, a.rng, a.climate), /^Сохранено/);

  const clock = new GameClock();
  const climate = new Climate(world);
  const result = doLoad(storage, DEFAULT_SETTINGS, clock, new Rng(1), climate);
  assert.match(result.message, /^Загружено/);
  assert.deepEqual(climate.getState(), a.climate.getState());
  assert.deepEqual(climate.temperature, a.climate.temperature);
  assert.equal(climate.month, a.climate.month);
});

test("загрузка старого сохранения не ломает климат уже идущей игры", () => {
  const storage = new MemoryStorage();
  storage.set(SLOT, JSON.stringify({ version: 1, clock: { hours: 2 * HOURS_PER_YEAR, speed: "pause" } }));
  const clock = new GameClock();
  const climate = new Climate(world);
  play(climate, clock, HOURS_PER_YEAR);
  climate.addGreenhouse(3);
  const result = doLoad(storage, DEFAULT_SETTINGS, new GameClock(), new Rng(1), climate);
  assert.match(result.message, /заполнены по умолчанию/);
  assert.equal(climate.greenhouse, 0);
  assert.equal(climate.month, 0);
});
