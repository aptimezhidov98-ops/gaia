import { test } from "node:test";
import assert from "node:assert/strict";
import { buildGrid } from "../src/sim/grid.ts";
import { buildTerrain } from "../src/sim/terrain.ts";
import { GameClock, HOURS_PER_YEAR, HOURS_PER_MONTH } from "../src/sim/clock.ts";
import { Climate, monthOfHours } from "../src/sim/climate.ts";

const cells = buildGrid(8);
const terrain = buildTerrain(cells);
const input = { cells, terrain };

const lat = (i: number) => (Math.asin(cells[i].position[1]) * 180) / Math.PI;
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const isLand = (i: number) => terrain[i].landShare >= 0.5;

/** Гонит часы и климат вместе, как будет в игре. */
function run(climate: Climate, clock: GameClock, hours: number, onMonth?: () => void): void {
  clock.setSpeed("fast");
  let left = hours;
  while (left > 0) {
    const step = Math.min(left, HOURS_PER_MONTH);
    for (const t of clock.advanceHours(step)) {
      climate.onTick(t);
      if (t.kind === "month") onMonth?.();
    }
    left -= step;
  }
}

test("начальный климат по зонам: экватор жаркий, полюса холодные", () => {
  const c = new Climate(input);
  const eq = [...cells.keys()].filter((i) => Math.abs(lat(i)) < 15);
  const pole = [...cells.keys()].filter((i) => Math.abs(lat(i)) > 70);
  assert.ok(mean(eq.map((i) => c.temperature[i])) > 20);
  assert.ok(mean(pole.map((i) => c.temperature[i])) < -5);
});

test("есть и пустыни, и влажные места; осадки не отрицательные", () => {
  const c = new Climate(input);
  assert.ok(c.precipitation.every((p) => p >= 0 && Number.isFinite(p)));
  const land = [...cells.keys()].filter(isLand);
  assert.ok(land.some((i) => c.precipitation[i] < 20), "нет сухих мест");
  assert.ok(land.some((i) => c.precipitation[i] > 120), "нет влажных мест");
});

test("времена года: на севере июль теплее января, на юге наоборот", () => {
  const c = new Climate(input);
  const clock = new GameClock();
  const north = [...cells.keys()].filter((i) => isLand(i) && lat(i) > 35 && lat(i) < 60 && terrain[i].height < 800);
  const south = [...cells.keys()].filter((i) => isLand(i) && lat(i) < -30 && lat(i) > -60 && terrain[i].height < 800);
  assert.ok(north.length > 0 && south.length > 0);
  const jan = mean(north.map((i) => c.temperature[i]));
  const janS = mean(south.map((i) => c.temperature[i]));
  run(c, clock, 6 * HOURS_PER_MONTH);
  assert.equal(c.month, 6);
  assert.ok(mean(north.map((i) => c.temperature[i])) > jan + 10);
  assert.ok(mean(south.map((i) => c.temperature[i])) < janS - 8);
});

test("соседи: рядом со снегом не бывает лета (кроме гор)", () => {
  const c = new Climate(input);
  const clock = new GameClock();
  let worst = 0;
  let snowNextToSummer = 0;
  const check = () => {
    for (const cell of cells) {
      for (const j of cell.neighbors) {
        if (Math.abs(terrain[cell.id].height - terrain[j].height) > 1500) continue;
        const a = c.temperature[cell.id];
        const b = c.temperature[j];
        worst = Math.max(worst, Math.abs(a - b));
        if ((a < -2 && b > 18) || (b < -2 && a > 18)) snowNextToSummer++;
      }
    }
  };
  check();
  run(c, clock, 3 * HOURS_PER_YEAR, check);
  assert.equal(snowNextToSummer, 0, "рядом со снегом оказалось лето");
  assert.ok(worst < 18, `самая большая разница между соседями ${worst}`);
});

test("без игрока на 200 лет: показатели в границах, климат не уползает", () => {
  const c = new Climate(input);
  const clock = new GameClock();
  const t0 = mean(c.temperature);
  let minT = Infinity;
  let maxT = -Infinity;
  run(c, clock, 200 * HOURS_PER_YEAR, () => {
    for (const t of c.temperature) {
      minT = Math.min(minT, t);
      maxT = Math.max(maxT, t);
    }
  });
  assert.ok(minT > -75 && maxT < 50, `температура вышла за границы: ${minT} ... ${maxT}`);
  assert.ok(c.humidity.every((h) => h >= 0 && h <= 1));
  assert.ok(c.precipitation.every((p) => p >= 0 && Number.isFinite(p)));
  assert.ok(Math.abs(mean(c.temperature) - t0) < 1, "средняя температура уползла");
  assert.ok(Math.hypot(...c.windEast, ...c.windNorth) / Math.sqrt(2 * cells.length) < 15);
});

test("парниковые газы нагревают планету и без нового роста не уходят в бесконечность", () => {
  const c = new Climate(input);
  const clock = new GameClock();
  run(c, clock, 2 * HOURS_PER_YEAR);
  const before = mean(c.temperature);
  c.addGreenhouse(2);
  run(c, clock, HOURS_PER_YEAR);
  const warmed = mean(c.temperature) - before;
  assert.ok(warmed > 2 && warmed < 5, `нагрев ${warmed}`);
  run(c, clock, 100 * HOURS_PER_YEAR);
  const later = mean(c.temperature) - before;
  assert.ok(later > 0 && later < 5, `через 100 лет ${later}`);
});

test("нагрев одной ячейки расходится по соседям и затухает с расстоянием", () => {
  const c = new Climate(input);
  const clock = new GameClock();
  const base = new Climate(input);
  const center = cells.findIndex((x, i) => isLand(i) && Math.abs(lat(i)) < 20);
  c.localForcingT[center] = 15;
  run(c, clock, 12 * HOURS_PER_MONTH);
  const base2 = new GameClock();
  run(base, base2, 12 * HOURS_PER_MONTH);
  const diff = (i: number) => c.temperature[i] - base.temperature[i];
  assert.ok(diff(center) > 6, `центр ${diff(center)}`);
  const ring1 = cells[center].neighbors;
  assert.ok(mean(ring1.map(diff)) > 0.5, `соседи не прогрелись: ${mean(ring1.map(diff))}`);
  assert.ok(mean(ring1.map(diff)) < diff(center));
  // Через 4 кольца почти не заметно.
  const dist = new Map<number, number>([[center, 0]]);
  const queue = [center];
  for (let h = 0; h < queue.length; h++) {
    for (const w of cells[queue[h]].neighbors) {
      if (!dist.has(w)) {
        dist.set(w, dist.get(queue[h])! + 1);
        queue.push(w);
      }
    }
  }
  const far = [...dist.entries()].filter(([, d]) => d >= 5).map(([i]) => i);
  assert.ok(Math.max(...far.map((i) => Math.abs(diff(i)))) < 1);
  // Сняли воздействие: через два года всё вернулось.
  c.localForcingT[center] = 0;
  run(c, clock, 2 * HOURS_PER_YEAR);
  run(base, base2, 2 * HOURS_PER_YEAR);
  assert.ok(Math.abs(diff(center)) < 1.5, `осталось ${diff(center)}`);
});

test("сохранение и загрузка не меняют ход климата", () => {
  const a = new Climate(input);
  const clockA = new GameClock();
  a.addGreenhouse(1);
  run(a, clockA, 3 * HOURS_PER_YEAR + 4 * HOURS_PER_MONTH);
  const saved = JSON.parse(JSON.stringify(a.getState()));
  const b = new Climate(input, saved, clockA.elapsedHours);
  assert.deepEqual(b.temperature, a.temperature);
  assert.deepEqual(b.precipitation, a.precipitation);
  const clockB = new GameClock();
  clockB.setState(clockA.getState());
  run(a, clockA, 5 * HOURS_PER_YEAR);
  run(b, clockB, 5 * HOURS_PER_YEAR);
  assert.deepEqual(b.getState(), a.getState());
  assert.deepEqual(b.temperature, a.temperature);
});

test("тот же старт даёт тот же результат", () => {
  const a = new Climate(input);
  const b = new Climate(input);
  run(a, new GameClock(), 20 * HOURS_PER_YEAR);
  run(b, new GameClock(), 20 * HOURS_PER_YEAR);
  assert.deepEqual(a.getState(), b.getState());
});

test("номер месяца по игровому времени", () => {
  assert.equal(monthOfHours(0), 0);
  assert.equal(monthOfHours(HOURS_PER_MONTH), 1);
  assert.equal(monthOfHours(HOURS_PER_YEAR), 0);
});
