import { test } from "node:test";
import assert from "node:assert/strict";
import { doLoad, doSave, SLOT } from "../src/ui/saveLoad.ts";
import { MemoryStorage, type SaveStorage } from "../src/sim/save.ts";
import { GameClock } from "../src/sim/clock.ts";
import { Rng } from "../src/sim/random.ts";
import { DEFAULT_SETTINGS } from "../src/sim/world.ts";

function played() {
  const clock = new GameClock();
  clock.setSpeed("slow");
  clock.advanceHours(5000);
  const rng = new Rng(7);
  rng.next();
  return { clock, rng };
}

test("сохранить, затем загрузить в чистую игру: время, скорость и генератор вернулись", () => {
  const storage = new MemoryStorage();
  const a = played();
  assert.match(doSave(storage, 7, DEFAULT_SETTINGS, a.clock, a.rng), /^Сохранено/);

  const clock = new GameClock();
  const rng = new Rng(1);
  const result = doLoad(storage, DEFAULT_SETTINGS, clock, rng);
  assert.match(result.message, /^Загружено/);
  assert.equal(result.seed, 7);
  assert.equal(clock.elapsedHours, 5000);
  assert.equal(clock.currentSpeed, "slow");
  assert.equal(rng.next(), a.rng.next());
});

test("пустая ячейка: сообщение, игра не меняется", () => {
  const clock = new GameClock();
  const rng = new Rng(1);
  const result = doLoad(new MemoryStorage(), DEFAULT_SETTINGS, clock, rng);
  assert.ok(result.message.length > 0);
  assert.equal(result.seed, undefined);
  assert.equal(clock.elapsedHours, 0);
});

test("браузер не даёт сохранять: понятное сообщение вместо ошибки", () => {
  const broken: SaveStorage = {
    get: () => null,
    set: () => {
      throw new Error("запрещено");
    },
  };
  const { clock, rng } = played();
  assert.match(doSave(broken, 1, DEFAULT_SETTINGS, clock, rng), /^Не удалось сохранить/);
});

test("слишком старое сохранение не открывается и игру не меняет", () => {
  const storage = new MemoryStorage();
  storage.set(SLOT, JSON.stringify({ version: 0 }));
  const clock = new GameClock();
  clock.advanceHours(10);
  const result = doLoad(storage, DEFAULT_SETTINGS, clock, new Rng(1));
  assert.match(result.message, /слишком старое/);
  assert.equal(clock.elapsedHours, 10);
});

test("мир в сохранении другой: загрузка отклоняется", () => {
  const storage = new MemoryStorage();
  const { clock, rng } = played();
  doSave(storage, 7, { ...DEFAULT_SETTINGS, regionCount: 70 }, clock, rng);
  const fresh = new GameClock();
  const result = doLoad(storage, DEFAULT_SETTINGS, fresh, new Rng(1));
  assert.match(result.message, /отличается/);
  assert.equal(fresh.elapsedHours, 0);
});

test("неполное сохранение загружается, и об этом сообщается", () => {
  const storage = new MemoryStorage();
  storage.set(SLOT, JSON.stringify({ version: 1, clock: { hours: 720, speed: "normal" } }));
  const clock = new GameClock();
  const result = doLoad(storage, DEFAULT_SETTINGS, clock, new Rng(1));
  assert.match(result.message, /заполнены по умолчанию/);
  assert.equal(clock.elapsedHours, 720);
});

test("хранилище живёт только до закрытия страницы: об этом сообщается", () => {
  const sessionStorage: SaveStorage & { persistent: boolean } = Object.assign(new MemoryStorage(), {
    persistent: false,
  });
  const { clock, rng } = played();
  assert.match(doSave(sessionStorage, 1, DEFAULT_SETTINGS, clock, rng), /только до закрытия страницы/);
  // и при этом загрузка в рамках той же страницы работает
  const fresh = new GameClock();
  assert.match(doLoad(sessionStorage, DEFAULT_SETTINGS, fresh, new Rng(1)).message, /^Загружено/);
  assert.equal(fresh.elapsedHours, clock.elapsedHours);
});
