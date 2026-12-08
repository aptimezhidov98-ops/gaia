import { test } from "node:test";
import assert from "node:assert/strict";
import {
  GameClock,
  calendarOf,
  modeOf,
  HOURS_PER_MONTH,
  HOURS_PER_YEAR,
  YEARS_PER_MULTIYEAR,
  type Speed,
} from "../src/sim/clock.ts";

const count = (ticks: { kind: string }[], kind: string) => ticks.filter((t) => t.kind === kind).length;

test("пять скоростей: подробный режим на паузе, обычной и медленной, пакетный на средней и быстрой", () => {
  const detailed: Speed[] = ["pause", "normal", "slow"];
  const batch: Speed[] = ["medium", "fast"];
  for (const s of detailed) assert.equal(modeOf(s), "detailed");
  for (const s of batch) assert.equal(modeOf(s), "batch");
});

test("пауза останавливает мир", () => {
  const clock = new GameClock();
  clock.setSpeed("pause");
  const ticks = clock.advance(0.25);
  assert.equal(ticks.length, 0);
  assert.equal(clock.elapsedHours, 0);
});

test("обычная скорость: быстрые шаги идут, месяцев ещё нет", () => {
  const clock = new GameClock();
  clock.setSpeed("normal");
  let ticks: { kind: string }[] = [];
  for (let i = 0; i < 12; i++) ticks = ticks.concat(clock.advance(0.25)); // 3 секунды
  assert.equal(clock.elapsedHours, 3);
  assert.equal(count(ticks, "fast"), 3);
  assert.equal(count(ticks, "month"), 0);
});

test("среднее ускорение: секунда реального времени это месяц игрового, без быстрых шагов", () => {
  const clock = new GameClock();
  clock.setSpeed("medium");
  let ticks: { kind: string }[] = [];
  for (let i = 0; i < 4; i++) ticks = ticks.concat(clock.advance(0.25));
  assert.equal(clock.elapsedHours, HOURS_PER_MONTH);
  assert.equal(count(ticks, "month"), 1);
  assert.equal(count(ticks, "fast"), 0);
});

test("быстрое ускорение: секунда это год, счёт месяцев и лет верный", () => {
  const clock = new GameClock();
  clock.setSpeed("fast");
  let ticks: { kind: string }[] = [];
  for (let i = 0; i < 4; i++) ticks = ticks.concat(clock.advance(0.25));
  assert.equal(clock.elapsedHours, HOURS_PER_YEAR);
  assert.equal(count(ticks, "month"), 12);
  assert.equal(count(ticks, "year"), 1);
  assert.deepEqual(clock.date, { year: 1, month: 1, day: 1, hour: 0 });
});

test("на границе года порядок: месяц, год, несколько лет", () => {
  const clock = new GameClock();
  clock.setSpeed("fast");
  const ticks = clock.advanceHours(HOURS_PER_YEAR * YEARS_PER_MULTIYEAR);
  const last3 = ticks.slice(-3).map((t) => t.kind);
  assert.deepEqual(last3, ["month", "year", "multiyear"]);
  assert.equal(count(ticks, "multiyear"), 1);
  assert.equal(count(ticks, "year"), YEARS_PER_MULTIYEAR);
});

test("результат не зависит от того, как время нарезано на кадры", () => {
  for (const speed of ["slow", "fast"] as Speed[]) {
    const a = new GameClock();
    a.setSpeed(speed);
    const whole = a.advanceHours(20000);
    const b = new GameClock();
    b.setSpeed(speed);
    const parts = [...b.advanceHours(7777), ...b.advanceHours(1), ...b.advanceHours(12222)];
    assert.deepEqual(parts, whole);
    assert.equal(a.elapsedHours, b.elapsedHours);
  }
});

test("смена скорости не теряет время", () => {
  const clock = new GameClock();
  clock.setSpeed("slow");
  clock.advanceHours(100);
  clock.setSpeed("fast");
  clock.advanceHours(HOURS_PER_YEAR);
  assert.equal(clock.elapsedHours, 100 + HOURS_PER_YEAR);
});

test("календарь: месяцы, дни, годы", () => {
  assert.deepEqual(calendarOf(0), { year: 0, month: 1, day: 1, hour: 0 });
  assert.deepEqual(calendarOf(HOURS_PER_MONTH), { year: 0, month: 2, day: 1, hour: 0 });
  assert.deepEqual(calendarOf(HOURS_PER_YEAR + 25), { year: 1, month: 1, day: 2, hour: 1 });
});

test("слишком большой кадр ограничен", () => {
  const clock = new GameClock();
  clock.setSpeed("fast");
  clock.advance(1000);
  assert.ok(clock.elapsedHours <= HOURS_PER_YEAR / 4);
});

test("сохранение и загрузка часов", () => {
  const a = new GameClock();
  a.setSpeed("slow");
  a.advanceHours(5000);
  const b = new GameClock();
  b.setState(a.getState());
  assert.equal(b.elapsedHours, 5000);
  assert.equal(b.currentSpeed, "slow");
  assert.deepEqual(b.advanceHours(100), a.advanceHours(100));
});
