// Замер: сколько поднимется море, если все блоки выбрали уголь и нефть. Игру не меняет.
import test from "node:test";
import assert from "node:assert/strict";
import { createWorld, DEFAULT_SETTINGS } from "../src/sim/world.ts";
import { GameClock, HOURS_PER_YEAR } from "../src/sim/clock.ts";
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
import { effectsOf } from "../src/sim/effects.ts";
import { TECHS } from "../src/sim/research.ts";
import { TECH_COUNT } from "../src/sim/researchState.ts";
import { stepWorld } from "../src/sim/step.ts";

const SEED = 1;
const YEARS = 2000;

test("замер: море при угле у всех", () => {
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
  const parts = { world, climate, ocean, geology, hydrology, soils, vegetation, microbes, animals, humans, landUse, nature, effects };

  const coal = TECHS.findIndex((t) => t.name === "уголь и нефть");
  const clean = TECHS.findIndex((t) => t.name === "гидро- и ветроэнергия");
  const startIce = hydrology.totalIce;
  const report: string[] = [];

  for (let y = 1; y <= YEARS; y++) {
    for (const tick of clock.advanceHours(HOURS_PER_YEAR)) stepWorld(tick, parts, SEED);
    // Кто выбрал чистую энергию, тому в замере подставляется уголь.
    const done = humans.threatState()?.research?.done as unknown[] | undefined;
    let onCoal = 0;
    for (let b = 0; done && b < world.blocks.length; b++) {
      const c = b * TECH_COUNT + coal;
      const h = b * TECH_COUNT + clean;
      if (done[h]) [done[c], done[h]] = [done[h], done[c]];
      if (done[c]) onCoal++;
    }
    if (y % 200 !== 0) continue;
    const temp = world.cells.reduce((sum, _, i) => sum + climate.temperature[i], 0) / world.cells.length;
    report.push(
      `год ${y} (уголь у ${onCoal}): температура ${temp.toFixed(1)} · море ${ocean.seaLevel.toFixed(2)} · льда осталось ${Math.round((hydrology.totalIce / startIce) * 100)}%`,
    );
  }
  console.log(report.join("\n"));
  assert.ok(Number.isFinite(ocean.seaLevel));
});
