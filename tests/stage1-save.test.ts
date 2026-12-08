import { test } from "node:test";
import assert from "node:assert/strict";
import {
  captureState,
  restoreState,
  serializeSave,
  parseSave,
  saveGame,
  loadGame,
  MemoryStorage,
  SAVE_FORMAT_VERSION,
} from "../src/sim/save.ts";
import { GameClock } from "../src/sim/clock.ts";
import { Rng } from "../src/sim/random.ts";
import { createWorld, DEFAULT_SETTINGS } from "../src/sim/world.ts";

function playedGame() {
  const clock = new GameClock();
  clock.setSpeed("slow");
  clock.advanceHours(5000);
  const rng = new Rng(42);
  for (let i = 0; i < 10; i++) rng.next();
  return { clock, rng };
}

test("сохранение и загрузка возвращают те же данные", () => {
  const { clock, rng } = playedGame();
  const data = captureState(42, DEFAULT_SETTINGS, clock, rng);
  const loaded = parseSave(serializeSave(data));
  assert.ok(loaded.ok);
  assert.deepEqual(loaded.data, data);
  assert.deepEqual(loaded.filled, []);
});

test("после загрузки мир продолжается так же, как без сохранения", () => {
  const { clock, rng } = playedGame();
  const data = captureState(42, DEFAULT_SETTINGS, clock, rng);

  // продолжаем без сохранения
  const ticksA = clock.advanceHours(3000);
  const randomA = [rng.next(), rng.next(), rng.next()];

  // загружаем и продолжаем
  const loaded = parseSave(serializeSave(data));
  assert.ok(loaded.ok);
  const restored = restoreState(loaded.data);
  const ticksB = restored.clock.advanceHours(3000);
  const randomB = [restored.rng.next(), restored.rng.next(), restored.rng.next()];

  assert.deepEqual(ticksB, ticksA);
  assert.deepEqual(randomB, randomA);
  assert.equal(restored.clock.elapsedHours, clock.elapsedHours);
});

test("мир после загрузки совпадает с исходным", () => {
  const { clock, rng } = playedGame();
  const loaded = parseSave(serializeSave(captureState(42, DEFAULT_SETTINGS, clock, rng)));
  assert.ok(loaded.ok);
  assert.equal(JSON.stringify(restoreState(loaded.data).world), JSON.stringify(createWorld()));
});

test("в старом сохранении недостающие поля заполняются по умолчанию", () => {
  const loaded = parseSave(JSON.stringify({ version: 1, clock: { hours: 720, speed: "normal" } }));
  assert.ok(loaded.ok);
  assert.equal(loaded.data.clock.hours, 720);
  assert.equal(loaded.data.clock.speed, "normal");
  assert.deepEqual(loaded.data.settings, DEFAULT_SETTINGS);
  assert.ok(loaded.filled.includes("seed"));
  assert.ok(loaded.filled.includes("settings.frequency"));
  assert.ok(loaded.filled.includes("rngState"));
  assert.equal(loaded.data.version, SAVE_FORMAT_VERSION);
});

test("слишком старое сохранение не открывается молча", () => {
  const loaded = parseSave(JSON.stringify({ version: 0 }));
  assert.equal(loaded.ok, false);
  if (!loaded.ok) {
    assert.equal(loaded.reason, "too_old");
    assert.ok(loaded.message.length > 0);
  }
});

test("сохранение из более новой версии не открывается молча", () => {
  const loaded = parseSave(JSON.stringify({ version: SAVE_FORMAT_VERSION + 1 }));
  assert.equal(loaded.ok, false);
  if (!loaded.ok) assert.equal(loaded.reason, "too_new");
});

test("повреждённое сохранение и неверные значения отклоняются с понятным сообщением", () => {
  for (const text of [
    "это не json",
    JSON.stringify({ clock: {} }),
    JSON.stringify({ version: 1, clock: { speed: "turbo" } }),
    JSON.stringify({ version: 1, clock: { hours: -5 } }),
    JSON.stringify({ version: 1, settings: { blockCount: 3 } }),
    JSON.stringify({ version: 1, settings: { regionCount: 100000 } }),
  ]) {
    const loaded = parseSave(text);
    assert.equal(loaded.ok, false, text);
    if (!loaded.ok) assert.ok(loaded.message.length > 0);
  }
});

test("хранилище: сохранить в ячейку и загрузить, пустая ячейка сообщает об этом", () => {
  const storage = new MemoryStorage();
  const empty = loadGame(storage, "slot1");
  assert.equal(empty.ok, false);
  if (!empty.ok) assert.equal(empty.reason, "empty");

  const { clock, rng } = playedGame();
  const data = captureState(42, DEFAULT_SETTINGS, clock, rng);
  saveGame(storage, "slot1", data);
  const loaded = loadGame(storage, "slot1");
  assert.ok(loaded.ok);
  assert.deepEqual(loaded.data, data);
});
