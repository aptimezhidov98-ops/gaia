import { test } from "node:test";
import assert from "node:assert/strict";
import { Climate } from "../src/sim/climate.ts";
import { GameClock, HOURS_PER_MONTH, HOURS_PER_YEAR } from "../src/sim/clock.ts";
import { CURRENT_COUNT, Ocean } from "../src/sim/ocean.ts";
import { createWorld } from "../src/sim/world.ts";

const mean = (a: number[]): number => a.reduce((x, y) => x + y, 0) / a.length;

/** Свежий мир (океан меняет долю суши, поэтому мир у каждой проверки свой). */
function setup(withOcean = true) {
  const world = createWorld();
  const climate = new Climate(world);
  const ocean = withOcean ? new Ocean(world, climate) : null;
  const clock = new GameClock();
  clock.setSpeed("fast");
  return { world, climate, ocean, clock };
}
type Game = ReturnType<typeof setup>;

function years(g: Game, count: number): void {
  for (let m = 0; m < 12 * count; m++) {
    for (const tick of g.clock.advanceHours(HOURS_PER_MONTH)) {
      g.climate.onTick(tick);
      g.ocean?.onTick(tick);
    }
  }
}

const originalLand = createWorld().terrain.map((t) => t.landShare);
const coastalIds = originalLand.map((s, i) => (s > 0 && s < 1 ? i : -1)).filter((i) => i >= 0);

test("течений от 10 до 15, у каждого маршрут из соседних морских ячеек", () => {
  const { world, ocean } = setup();
  const list = ocean!.currents;
  assert.ok(list.length >= 10 && list.length <= 15);
  assert.equal(list.length, CURRENT_COUNT);
  assert.equal(new Set(list.map((c) => c.name)).size, list.length);
  for (const c of list) {
    assert.ok(c.path.length >= 3, c.name);
    assert.ok(c.norm > 0 && c.norm <= 100, c.name);
    assert.ok(c.sensitivity >= 0 && c.sensitivity <= 1, c.name);
    for (const cell of c.path) assert.equal(originalLand[cell], 0, `${c.name}: ячейка ${cell} не море`);
    for (let i = 1; i < c.path.length; i++) {
      assert.ok(world.cells[c.path[i - 1]].neighbors.includes(c.path[i]), `${c.name}: разрыв маршрута`);
    }
  }
  assert.ok(list.some((c) => c.warm) && list.some((c) => !c.warm));
});

test("маршруты одинаковы в каждой партии", () => {
  const a = setup().ocean!.currents;
  const b = setup().ocean!.currents;
  assert.deepEqual(a, b);
});

test("новый мир: вода близка к воздуху, течения в норме, уровень нулевой, суша как на карте", () => {
  const { world, climate, ocean } = setup();
  const o = ocean!;
  const gaps: number[] = [];
  world.terrain.forEach((t, i) => {
    assert.equal(t.landShare, originalLand[i]);
    if (originalLand[i] < 1) {
      assert.equal(o.hasWater(i), true);
      gaps.push(Math.abs(o.waterTemperature(i)! - Math.max(climate.temperature[i], -1.8)));
    } else {
      assert.equal(o.hasWater(i), false);
      assert.equal(o.waterTemperature(i), null);
    }
  });
  assert.ok(mean(gaps) < 2, `вода и воздух расходятся на ${mean(gaps)}`);
  o.currents.forEach((c) => assert.equal(o.strengthOf(c.id), c.norm));
  assert.equal(o.seaLevel, 0);
  assert.ok(o.forcingT.every((v) => v === 0));
});

test("без игрока океан климат не сдвигает, уровень и берега не уходят", () => {
  const a = setup(false);
  const b = setup(true);
  years(a, 60);
  years(b, 60);
  let worst = 0;
  for (let i = 0; i < a.climate.cellCount; i++) {
    worst = Math.max(worst, Math.abs(a.climate.temperature[i] - b.climate.temperature[i]));
  }
  assert.ok(worst < 0.05, `воздух разошёлся на ${worst}`);
  assert.ok(Math.abs(b.ocean!.seaLevel) < 0.05);
  const st = b.ocean!.getState();
  assert.ok(st.seaT.every((v) => v > -60 && v < 60));
  b.world.terrain.forEach((t, i) => assert.ok(Math.abs(t.landShare - originalLand[i]) < 0.01));
  b.ocean!.currents.forEach((c) => assert.ok(Math.abs(b.ocean!.strengthOf(c.id) - c.norm) < 0.5));
});

test("вода отстаёт от воздуха: при резком потеплении она греется медленнее", () => {
  const control = setup();
  const warm = setup();
  warm.climate.addGreenhouse(3);
  years(control, 0);
  for (const g of [control, warm]) {
    for (let m = 0; m < 3; m++) {
      for (const tick of g.clock.advanceHours(HOURS_PER_MONTH)) {
        g.climate.onTick(tick);
        g.ocean!.onTick(tick);
      }
    }
  }
  const sea = originalLand.map((s, i) => (s === 0 ? i : -1)).filter((i) => i >= 0);
  const airGain = mean(sea.map((i) => warm.climate.temperature[i] - control.climate.temperature[i]));
  const waterGain = mean(sea.map((i) => warm.ocean!.waterTemperature(i)! - control.ocean!.waterTemperature(i)!));
  assert.ok(airGain > 0.3, `воздух потеплел только на ${airGain}`);
  assert.ok(waterGain > 0 && waterGain < airGain, `вода ${waterGain}, воздух ${airGain}`);
});

test("потепление: глубина тормозит потепление, уровень моря растёт, низкие берега теряют сушу", () => {
  const without = setup(false);
  const withOcean = setup(true);
  without.climate.addGreenhouse(1.5);
  withOcean.climate.addGreenhouse(1.5);
  years(without, 20);
  years(withOcean, 20);
  assert.ok(
    mean(withOcean.climate.temperature) < mean(without.climate.temperature) - 0.05,
    "глубина не затормозила потепление",
  );
  assert.ok(withOcean.ocean!.surfaceAnomaly > withOcean.ocean!.deepHeat, "глубина должна отставать от поверхности");

  years(withOcean, 40);
  const o = withOcean.ocean!;
  assert.ok(o.seaLevel > 0.4, `уровень ${o.seaLevel}`);

  const low = coastalIds.filter((i) => withOcean.world.terrain[i].height < 100);
  const high = coastalIds.filter((i) => withOcean.world.terrain[i].height > 300);
  assert.ok(low.length > 0);
  const lossLow = mean(low.map((i) => (originalLand[i] - withOcean.world.terrain[i].landShare) / originalLand[i]));
  assert.ok(lossLow > 0.05, `низкие берега потеряли ${lossLow}`);
  for (const i of high) assert.equal(withOcean.world.terrain[i].landShare, originalLand[i]);
  withOcean.world.terrain.forEach((t, i) => {
    assert.ok(t.landShare <= originalLand[i] + 1e-9);
    if (originalLand[i] === 0 || originalLand[i] === 1) assert.equal(t.landShare, originalLand[i]);
  });
});

test("суша берега уходит не быстрее нескольких процентов за год", () => {
  const g = setup();
  g.climate.addGreenhouse(5);
  let prev = g.world.terrain.map((t) => t.landShare);
  for (let y = 0; y < 40; y++) {
    years(g, 1);
    g.world.terrain.forEach((t, i) => assert.ok(Math.abs(t.landShare - prev[i]) <= 0.0301, `год ${y}, ячейка ${i}`));
    prev = g.world.terrain.map((t) => t.landShare);
  }
});

test("климат остыл, море опустилось: суша берегов возвращается, но не больше исходной", () => {
  const g = setup();
  g.climate.addGreenhouse(3);
  years(g, 40);
  const peakLevel = g.ocean!.seaLevel;
  const lowestLand = mean(coastalIds.map((i) => g.world.terrain[i].landShare));
  assert.ok(lowestLand < mean(coastalIds.map((i) => originalLand[i])));
  g.climate.addGreenhouse(-g.climate.greenhouse);
  years(g, 200);
  assert.ok(g.ocean!.seaLevel < peakLevel, `уровень ${g.ocean!.seaLevel} против ${peakLevel}`);
  assert.ok(mean(coastalIds.map((i) => g.world.terrain[i].landShare)) > lowestLand);
  coastalIds.forEach((i) => assert.ok(g.world.terrain[i].landShare <= originalLand[i] + 1e-9));
});

test("ослабленное тёплое течение остужает соседей, холодное греет, сила сама возвращается к норме", () => {
  for (const warm of [true, false]) {
    const id = warm ? 0 : 6;
    const control = setup();
    const lever = setup();
    assert.equal(lever.ocean!.currents[id].warm, warm);
    lever.ocean!.addStrength(id, -40);
    years(control, 1);
    years(lever, 1);
    const near = (lever.ocean as unknown as { influence: [number, number][][] }).influence[id]
      .filter(([, w]) => w === 0.5)
      .map(([c]) => c);
    const shift = mean(near.map((c) => lever.climate.temperature[c] - control.climate.temperature[c]));
    if (warm) assert.ok(shift < -0.25, `тёплое: сдвиг ${shift}`);
    else assert.ok(shift > 0.25, `холодное: сдвиг ${shift}`);
    // Далёкие ячейки не затронуты.
    const global = mean(lever.climate.temperature) - mean(control.climate.temperature);
    assert.ok(Math.abs(global) < 0.15, `глобально ${global}`);

    let last = lever.ocean!.strengthOf(id);
    for (let y = 0; y < 20; y++) {
      years(lever, 1);
      const now = lever.ocean!.strengthOf(id);
      assert.ok(now >= last, "сила должна расти к норме");
      last = now;
    }
    assert.ok(Math.abs(last - lever.ocean!.currents[id].norm) < 4, `сила через 20 лет ${last}`);
  }
});

test("рычаг силы течения не выходит за 0-100%", () => {
  const { ocean } = setup();
  ocean!.addStrength(0, -500);
  assert.equal(ocean!.strengthOf(0), 0);
  ocean!.addStrength(0, 500);
  assert.equal(ocean!.strengthOf(0), 100);
});

test("таяние льда поднимает море и ослабляет течения, полярные сильнее тропических", () => {
  const g = setup();
  for (let y = 0; y < 10; y++) {
    g.ocean!.addMelt(0.01);
    years(g, 1);
  }
  const o = g.ocean!;
  assert.ok(o.seaLevel >= 0.1 && o.seaLevel < 0.2, `уровень ${o.seaLevel}`);
  const ratio = (id: number) => o.strengthOf(id) / o.currents[id].norm;
  const bySensitivity = [...o.currents].sort((a, b) => a.sensitivity - b.sensitivity);
  const least = bySensitivity[0];
  const most = bySensitivity[bySensitivity.length - 1];
  assert.ok(ratio(most.id) < 0.8, `полярное течение ${ratio(most.id)}`);
  assert.ok(ratio(most.id) < ratio(least.id), "полярное должно слабеть сильнее");

  const calm = setup();
  years(calm, 10);
  calm.ocean!.currents.forEach((c) => assert.ok(calm.ocean!.strengthOf(c.id) > c.norm - 0.5));
});

test("лишние тики океан не читает, одинаковые партии идут одинаково", () => {
  const a = setup();
  const b = setup();
  for (const g of [a, b]) {
    g.climate.addGreenhouse(1);
    g.ocean!.addStrength(2, -20);
  }
  years(a, 15);
  years(b, 15);
  assert.deepEqual(a.ocean!.getState(), b.ocean!.getState());
  const before = a.ocean!.getState();
  a.ocean!.onTick({ kind: "fast", hours: 1 });
  a.ocean!.onTick({ kind: "multiyear", hours: HOURS_PER_YEAR * 5 });
  assert.deepEqual(a.ocean!.getState(), before);
});
