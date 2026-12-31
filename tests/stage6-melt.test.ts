// Замер: почему после 1200 года разгоняется таяние льда и растёт море.
// Один и тот же мир считается четыре раза, каждый раз с одной отключённой причиной.
// Это временная проверка: после починки её можно удалить.
import test from "node:test";
import assert from "node:assert/strict";
import { createWorld, DEFAULT_SETTINGS } from "../src/sim/world.ts";
import { GameClock, HOURS_PER_YEAR, MONTHS_PER_YEAR } from "../src/sim/clock.ts";
import { Climate } from "../src/sim/climate.ts";
import { Geology } from "../src/sim/geology.ts";
import { Ocean } from "../src/sim/ocean.ts";
import { Soils } from "../src/sim/soils.ts";
import { Hydrology } from "../src/sim/hydrology.ts";
import { Vegetation } from "../src/sim/vegetation.ts";
import { Microbes } from "../src/sim/microbes.ts";
import { Animals } from "../src/sim/animals.ts";
import { Humans } from "../src/sim/humans.ts";
import { LandUse } from "../src/sim/landUse.ts";
import { Nature } from "../src/sim/nature.ts";
import { societyTick } from "../src/sim/society.ts";
import { updateCities } from "../src/sim/cities.ts";
import { economyTick } from "../src/sim/economy.ts";
import { effectsOf } from "../src/sim/effects.ts";
import { damsTick, withCoastDams, withRiverDams } from "../src/sim/dams.ts";
import { borderOf, relationsTick } from "../src/sim/relations.ts";
import { developmentOf, researchTick } from "../src/sim/research.ts";
import { outlookTick } from "../src/sim/outlook.ts";

const SEED = 1;
const YEARS = 1500;
/** Лёд толще этого в начале партии считается ледяным щитом (половина предела ячейки), мм. */
const THICK = 400000;

/** Мир собирается и считается в том же порядке, что и в игре (src/main.ts). */
function setup() {
  const world = createWorld(DEFAULT_SETTINGS);
  const clock = new GameClock();
  clock.setSpeed("fast");
  const climate = new Climate(world);
  const geology = new Geology(world);
  const ocean = new Ocean(world, climate);
  const soils = new Soils(world, climate);
  const hydrology = new Hydrology(world, climate, ocean, undefined, soils.permeability);
  const vegetation = new Vegetation(world, climate, hydrology, ocean, soils);
  soils.setCoverSource(vegetation);
  const microbes = new Microbes(world, climate, hydrology, ocean, soils, vegetation);
  soils.setFertilitySource(microbes);
  const animals = new Animals(world, climate, hydrology, ocean, vegetation, microbes);
  const humans = new Humans(world, SEED, climate, hydrology, soils);
  const landUse = new LandUse(world, humans, soils);
  vegetation.setLandUse(landUse);
  animals.setLandUse(landUse);
  soils.setFieldSource(landUse);
  const effects = (block: number) => effectsOf(humans.threatState(), block);
  const nature = new Nature({ world, climate, water: hydrology, soils, vegetation, animals, geology, humans, landUse, effects });

  const year = (): void => {
    for (const tick of clock.advanceHours(HOURS_PER_YEAR)) {
      climate.onTick(tick);
      withCoastDams(tick, ocean, humans.threatState(), () => ocean.onTick(tick));
      geology.onTick(tick);
      withRiverDams(tick, hydrology, humans.threatState(), () => hydrology.onTick(tick));
      vegetation.onTick(tick);
      microbes.onTick(tick);
      animals.onTick(tick);
      soils.onTick(tick, hydrology);
      nature.onTick(tick);
      const border = tick.kind === "year" ? borderOf(world, humans, SEED) : undefined;
      societyTick(tick, { world, humans, nature, landUse, soils, effects, border });
      updateCities(tick, humans);
      outlookTick(tick, { world, humans, climate, soils, water: hydrology }, humans.threatState(), developmentOf(humans.threatState(), world.blocks.length));
      researchTick(tick, { world, humans, water: hydrology, soils, geology, vegetation });
      relationsTick(tick, { world, humans, nature, seed: SEED }, border);
      damsTick(tick, { world, humans, water: hydrology, ocean });
      economyTick(tick, { world, humans, landUse, soils, water: hydrology, geology, climate, vegetation, effects });
    }
  };

  return { world, climate, ocean, hydrology, year };
}

type World = ReturnType<typeof setup>;

const VARIANTS: { name: string; hold: (w: World) => void }[] = [
  { name: "как сейчас", hold: () => {} },
  {
    name: "течения всегда в норме",
    hold: ({ ocean }) => {
      for (const c of ocean.currents) ocean.addStrength(c.id, c.norm - ocean.strengthOf(c.id));
    },
  },
  {
    name: "течения не слабее половины нормы",
    hold: ({ ocean }) => {
      for (const c of ocean.currents) {
        const low = c.norm / 2 - ocean.strengthOf(c.id);
        if (low > 0) ocean.addStrength(c.id, low);
      }
    },
  },
  {
    name: "без потепления от выбросов",
    hold: ({ climate }) => climate.addGreenhouse(-climate.greenhouse),
  },
];

test("замер таяния льда", () => {
  const out: string[] = [];

  for (const variant of VARIANTS) {
    const w = setup();
    const { world, climate, ocean, hydrology } = w;
    const cells = world.cells.map((_, i) => i);
    const seaCells = Math.max(1, world.terrain.filter((t) => !(t.landShare > 0)).length);
    const sheet = cells.filter((i) => hydrology.iceOf(i) >= THICK);
    const startIce = cells.map((i) => hydrology.iceOf(i));

    const near = (warm: boolean): number => {
      const zone = new Set<number>();
      for (const c of ocean.currents) {
        if (c.warm !== warm) continue;
        for (const cell of c.path) {
          zone.add(cell);
          for (const n of world.cells[cell].neighbors) zone.add(n);
        }
      }
      return sheet.filter((i) => zone.has(i)).length;
    };
    const power = (warm: boolean): number => {
      const list = ocean.currents.filter((c) => c.warm === warm);
      return (100 * list.reduce((s, c) => s + ocean.strengthOf(c.id) / c.norm, 0)) / list.length;
    };
    const mean = (f: (i: number) => number): number => sheet.reduce((s, i) => s + f(i), 0) / Math.max(1, sheet.length);

    out.push(`ОТЧЁТ ЛЬДА · ${variant.name} · ячеек щита ${sheet.length}, рядом с холодными течениями ${near(false)}, с тёплыми ${near(true)}`);

    for (let y = 1; y <= YEARS; y++) {
      w.year();
      variant.hold(w);
      if (y < 900 || y % 100 !== 0) continue;
      const norm = climate.getState().normT;
      const warmest = mean((i) => Math.max(...norm.slice(i * MONTHS_PER_YEAR, (i + 1) * MONTHS_PER_YEAR)));
      const thinned = sheet.filter((i) => hydrology.iceOf(i) < THICK).length;
      const lost = (list: number[]): number =>
        list.reduce((s, i) => s + startIce[i] - hydrology.iceOf(i), 0) / (seaCells * 1000);
      out.push(
        `год ${y} · ${variant.name} · море ${ocean.seaLevel.toFixed(2)} (щит дал ${lost(sheet).toFixed(2)}, остальной лёд ${lost(cells.filter((i) => !sheet.includes(i))).toFixed(2)}) · газы ${climate.greenhouse.toFixed(2)} · течения: тёплые ${power(true).toFixed(0)}%, холодные ${power(false).toFixed(0)}% · щит: тёплый месяц ${warmest.toFixed(2)}°, толчок океана ${mean((i) => ocean.forcingT[i]).toFixed(2)}°, истончилось ячеек ${thinned}`,
      );
    }
    assert.ok(Number.isFinite(ocean.seaLevel), `${variant.name}: уровень моря сломался`);
  }

  console.log(out.join("\n"));
});
