import { test } from "node:test";
import assert from "node:assert/strict";
import { Climate } from "../src/sim/climate.ts";
import { GameClock, HOURS_PER_MONTH } from "../src/sim/clock.ts";
import { Hydrology } from "../src/sim/hydrology.ts";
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
import { Soils, SOIL_KINDS, validateSoilsState } from "../src/sim/soils.ts";
import { createWorld, DEFAULT_SETTINGS } from "../src/sim/world.ts";
import { doLoad, doSave } from "../src/ui/saveLoad.ts";

function setup() {
  const world = createWorld();
  const climate = new Climate(world);
  const ocean = new Ocean(world, climate);
  const soils = new Soils(world, climate);
  const hydrology = new Hydrology(world, climate, ocean, undefined, soils.permeability);
  const clock = new GameClock();
  clock.setSpeed("fast");
  const rng = new Rng(7);
  return { world, climate, ocean, soils, hydrology, clock, rng };
}
type Game = ReturnType<typeof setup>;

function months(g: Game, count: number): void {
  for (let m = 0; m < count; m++) {
    for (const tick of g.clock.advanceHours(HOURS_PER_MONTH)) {
      g.climate.onTick(tick);
      g.ocean.onTick(tick);
      g.hydrology.onTick(tick);
      g.soils.onTick(tick, g.hydrology);
    }
  }
}

const landCells = (g: Game): number[] =>
  g.world.terrain.map((t, i) => (t.landShare > 0 ? i : -1)).filter((i) => i >= 0);

const mean = (a: number[]): number => a.reduce((x, y) => x + y, 0) / a.length;

test("начало партии: у суши есть тип и плодородие не выше потолка, в море почвы нет", () => {
  const g = setup();
  const land = new Set(landCells(g));
  const kinds = new Set<string>();
  g.world.terrain.forEach((_, i) => {
    if (land.has(i)) {
      const kind = g.soils.kindOf(i);
      assert.ok(kind !== null);
      kinds.add(kind);
      assert.ok(g.soils.fertilityOf(i) > 0 && g.soils.fertilityOf(i) <= g.soils.ceilingOf(i));
      assert.equal(g.soils.pollutionOf(i), 0);
    } else {
      assert.equal(g.soils.kindOf(i), null);
      assert.equal(g.soils.fertilityOf(i), 0);
    }
  });
  assert.ok(kinds.size >= 2, "типов почвы должно быть несколько");
  assert.ok(validateSoilsState(g.soils.getState(), g.world.cells.length));
  assert.ok(SOIL_KINDS.length >= kinds.size);
});

test("вода берёт проницаемость грунта у почв, начальное состояние воды в границах", () => {
  const g = setup();
  assert.equal(g.hydrology.permeability, g.soils.permeability, "один и тот же массив");
  const values = new Set(landCells(g).map((i) => g.soils.permeability[i]));
  assert.ok(values.size >= 2, "проницаемость зависит от типа почвы");
  const land = landCells(g);
  assert.ok(g.hydrology.riverCount > 0, "реки должны быть");
  assert.ok(g.hydrology.riverCount < land.length * 0.4, "рек не больше 40% суши");
  assert.ok(g.hydrology.totalIce > 0, "лёд должен быть");
});

test("без игрока 100 лет: плодородие в границах, склоны беднее ровных мест", () => {
  const g = setup();
  const land = landCells(g);
  months(g, 12 * 100);
  assert.ok(validateSoilsState(g.soils.getState(), g.world.cells.length));
  const ratio = (i: number): number => g.soils.fertilityOf(i) / g.soils.ceilingOf(i);
  assert.ok(mean(land.map(ratio)) > 0.4, "почвы не должны вырождаться без игрока");

  const steep: number[] = [];
  const flat: number[] = [];
  for (const i of land) {
    const d = g.hydrology.directionOf(i);
    const drop = d < 0 ? 0 : g.world.terrain[i].height - g.world.terrain[d].height;
    if (drop >= 800) steep.push(ratio(i));
    else if (drop <= 50) flat.push(ratio(i));
  }
  assert.ok(steep.length > 0 && flat.length > 0, "на карте есть и крутые склоны, и ровные места");
  assert.ok(mean(steep) < mean(flat), "эрозия обедняет склоны");
});

test("воздействия: плодородие не выше потолка, загрязнение 0-100, море и неверные числа ничего не меняют", () => {
  const g = setup();
  const land = landCells(g)[0];
  const sea = g.world.terrain.findIndex((t) => t.landShare === 0);
  g.soils.addFertility(land, 1000);
  assert.equal(g.soils.fertilityOf(land), g.soils.ceilingOf(land));
  g.soils.addFertility(land, -1000);
  assert.equal(g.soils.fertilityOf(land), 0);
  g.soils.addPollution(land, 500);
  assert.equal(g.soils.pollutionOf(land), 100);
  g.soils.addPollution(land, NaN);
  g.soils.addFertility(land, NaN);
  assert.equal(g.soils.pollutionOf(land), 100);
  assert.equal(g.soils.fertilityOf(land), 0);
  g.soils.addFertility(sea, 10);
  g.soils.addPollution(sea, 10);
  assert.equal(g.soils.fertilityOf(sea), 0);
  assert.equal(g.soils.pollutionOf(sea), 0);
  assert.ok(validateSoilsState(g.soils.getState(), g.world.cells.length));
});

test("почвы сохраняются, и после загрузки мир идёт так же, как без сохранения", () => {
  const g = setup();
  months(g, 12 * 5 + 3);
  const data = captureState(7, DEFAULT_SETTINGS, g.clock, g.rng, g.climate, g.ocean, undefined, g.hydrology, g.soils);
  const loaded = parseSave(serializeSave(data));
  assert.ok(loaded.ok);
  assert.deepEqual(loaded.data, data);
  assert.deepEqual(loaded.filled, []);
  assert.equal(loaded.data.version, SAVE_FORMAT_VERSION);

  const restored = restoreState(loaded.data);
  assert.deepEqual(restored.soils.getState(), g.soils.getState());
  assert.equal(restored.hydrology.permeability, restored.soils.permeability);
  // В этой проверке растений и микробов нет, отключаем их и у загруженного мира.
  restored.soils.setCoverSource(null);
  restored.soils.setFertilitySource(null);
  months(g, 12 * 20);
  months(
    {
      world: restored.world,
      climate: restored.climate,
      ocean: restored.ocean,
      soils: restored.soils,
      hydrology: restored.hydrology,
      clock: restored.clock,
      rng: restored.rng,
    },
    12 * 20,
  );
  assert.deepEqual(restored.soils.getState(), g.soils.getState());
  assert.deepEqual(restored.hydrology.getState(), g.hydrology.getState());
});

test("старое сохранение без почв открывается: почвы строятся заново", () => {
  const g = setup();
  months(g, 12 * 3);
  const old = JSON.parse(
    serializeSave(captureState(7, DEFAULT_SETTINGS, g.clock, g.rng, g.climate, g.ocean, undefined, g.hydrology)),
  );
  old.version = 5;
  const loaded = parseSave(JSON.stringify(old));
  assert.ok(loaded.ok);
  assert.equal(loaded.data.soils, undefined);
  assert.deepEqual(loaded.filled, ["soils", "vegetation", "microbes", "animals", "humans", "landUse"]);
  const restored = restoreState(loaded.data);
  assert.deepEqual(restored.soils.getState(), new Soils(restored.world, restored.climate).getState());
  assert.ok(validateSoilsState(restored.soils.getState(), restored.world.cells.length));
});

test("повреждённые почвы в сохранении отклоняются с понятным сообщением", () => {
  const g = setup();
  const data = JSON.parse(
    serializeSave(captureState(7, DEFAULT_SETTINGS, g.clock, g.rng, g.climate, g.ocean, undefined, g.hydrology, g.soils)),
  );
  const s = data.soils;
  const broken = [
    { ...data, soils: { ...s, type: s.type.slice(1) } },
    { ...data, soils: { ...s, type: s.type.map(() => 99) } },
    { ...data, soils: { ...s, fertility: s.fertility.map(() => 101) } },
    { ...data, soils: { ...s, fertility: s.fertility.map(() => 100) } },
    { ...data, soils: { ...s, pollution: s.pollution.map(() => -1) } },
    { ...data, soils: { ...s, fertility: "богато" } },
    { ...data, soils: 5 },
  ];
  for (const b of broken) {
    const loaded = parseSave(JSON.stringify(b));
    assert.equal(loaded.ok, false);
    if (!loaded.ok) assert.match(loaded.message, /почв/);
  }
});

test("кнопки: загрузка возвращает почвы на место, объект и массив проницаемости остаются теми же", () => {
  const storage = new MemoryStorage();
  const a = setup();
  months(a, 12 * 4);
  a.soils.addPollution(landCells(a)[0], 40);
  assert.match(
    doSave(storage, 7, DEFAULT_SETTINGS, a.clock, a.rng, a.climate, a.ocean, undefined, a.hydrology, a.soils),
    /^Сохранено/,
  );
  const saved = a.soils.getState();

  const b = setup();
  months(b, 12 * 2);
  const permeability = b.soils.permeability;
  assert.notDeepEqual(b.soils.getState(), saved);
  const result = doLoad(storage, DEFAULT_SETTINGS, b.clock, b.rng, b.climate, b.ocean, undefined, b.hydrology, b.soils);
  assert.match(result.message, /^Загружено/);
  assert.deepEqual(b.soils.getState(), saved);
  assert.equal(b.soils.permeability, permeability);
  assert.equal(b.hydrology.permeability, permeability);
});
