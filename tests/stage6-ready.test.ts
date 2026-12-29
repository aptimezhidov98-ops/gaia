// Этап 6: условия готовности на всём мире сразу, долгий прогон без игрока («План прототипа ядра», п. 8).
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
import { LandUse, WILD } from "../src/sim/landUse.ts";
import { Nature } from "../src/sim/nature.ts";
import { societyTick } from "../src/sim/society.ts";
import { updateCities } from "../src/sim/cities.ts";
import { economyTick } from "../src/sim/economy.ts";
import { effectsOf } from "../src/sim/effects.ts";
import { damsOf, damsTick, withCoastDams, withRiverDams } from "../src/sim/dams.ts";
import { borderOf, relationsTick } from "../src/sim/relations.ts";
import { developmentOf, epochOf, researchTick, TECHS } from "../src/sim/research.ts";
import { TECH_COUNT } from "../src/sim/researchState.ts";
import { outlookTick } from "../src/sim/outlook.ts";
import { sharesOf } from "../src/sim/threats.ts";

const SEED = 1;
const YEARS = 1500;
const REPEAT = 1200;
const FORKS = [
  ["удобрения и химия", "бережное земледелие"],
  ["уголь и нефть", "гидро- и ветроэнергия"],
];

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

  const meanTemp = (): number => world.cells.reduce((sum, _, i) => sum + climate.temperature[i], 0) / world.cells.length;
  const wildShare = (): number => {
    let wild = 0;
    let land = 0;
    world.terrain.forEach((t, i) => {
      wild += landUse.shareOf(i, WILD) * t.landShare;
      land += t.landShare;
    });
    return wild / land;
  };
  const snapshot = (): string =>
    JSON.stringify([humans.getState(), landUse.getState(), ocean.seaLevel, Array.from(climate.temperature)]);

  return { world, climate, ocean, humans, year, meanTemp, wildShare, snapshot };
}

test("этап 6: долгий прогон всего мира без игрока", () => {
  const a = setup();
  const blocks = a.world.blocks.length;
  const enteredAt = new Array<number>(blocks).fill(0);
  const report: string[] = [];
  let differentSpending = false;
  let saved = "";
  a.year();
  const startPeople = a.humans.totalPopulation();
  const startTemp = a.meanTemp();

  for (let y = 2; y <= YEARS; y++) {
    a.year();
    if (y === REPEAT) saved = a.snapshot();
    const threats = a.humans.threatState();
    for (let b = 0; b < blocks; b++) {
      if (!enteredAt[b] && threats?.research && epochOf(threats.research, b) >= 2) enteredAt[b] = y;
    }
    if (y % 10 !== 0) continue;
    assert.ok(Number.isFinite(a.meanTemp()) && Number.isFinite(a.ocean.seaLevel), `год ${y}: климат сломался`);
    assert.ok(Number.isFinite(a.humans.totalPopulation()), `год ${y}: население сломалось`);
    for (let b = 0; b < blocks; b++) {
      const funds = a.humans.fundsOf(b);
      assert.ok(Number.isFinite(funds) && funds >= 0, `год ${y}, блок ${b}: средства ${funds}`);
    }
    const spending = new Set(Array.from({ length: blocks }, (_, b) => JSON.stringify(sharesOf(threats!, b))));
    if (spending.size > 1) differentSpending = true;
    if (y % 300 === 0) {
      report.push(
        `год ${y}: людей ${Math.round(a.humans.totalPopulation() / 1e6)} млн · температура ${a.meanTemp().toFixed(1)} · море ${a.ocean.seaLevel.toFixed(2)} · дикая природа ${Math.round(a.wildShare() * 100)}% · дамб ${damsOf(threats).length}`,
      );
    }
  }

  const done = a.humans.threatState()!.research!.done;
  const has = (b: number, name: string): boolean => !!done[b * TECH_COUNT + TECHS.findIndex((t) => t.name === name)];
  const chosen = FORKS.map(() => new Set<string>());
  for (let b = 0; b < blocks; b++) {
    const picks = FORKS.map((fork, f) => {
      const pick = fork.find((name) => has(b, name));
      if (pick) chosen[f].add(pick);
      return pick ?? "—";
    });
    report.push(`блок ${b} (${a.humans.leaningNameOf(b)}): эпоха 2 с года ${enteredAt[b] || "—"} · ${picks.join(" · ")}`);
  }
  const people = a.humans.totalPopulation();
  report.push(`в начале: людей ${Math.round(startPeople / 1e6)} млн · температура ${startTemp.toFixed(1)}`);
  console.log(`ОТЧЁТ ЭТАПА 6\n${report.join("\n")}`);

  // Всё в границах.
  assert.ok(people > startPeople / 4 && people < startPeople * 5, `люди: ${startPeople} → ${people}`);
  assert.ok(Math.abs(a.meanTemp() - startTemp) < 5, `температура: ${startTemp} → ${a.meanTemp()}`);
  assert.ok(Math.abs(a.ocean.seaLevel) < 5, `море: ${a.ocean.seaLevel}`);
  assert.ok(a.wildShare() > 0.1, `дикой природы почти не осталось: ${a.wildShare()}`);
  // Тот же seed даёт тот же результат.
  const b = setup();
  for (let y = 1; y <= REPEAT; y++) b.year();
  assert.equal(b.snapshot(), saved, "повтор с тем же seed разошёлся");

  // Блоки разные.
  assert.ok(enteredAt.some((y) => y > 0), "ни один блок не дошёл до эпохи 2");
  assert.ok(new Set(enteredAt).size > 1, "все блоки вошли в эпоху 2 одновременно");
  assert.ok(chosen.some((set) => set.size > 1), "все блоки выбрали одни и те же ветки");
  assert.ok(differentSpending, "все блоки всегда тратят одинаково");
});
