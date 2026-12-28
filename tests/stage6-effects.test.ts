// Этап 6, кусок 4а: технологии меняют мир («Человечество», п. 9.2-9.3 и 11).
import test from "node:test";
import assert from "node:assert/strict";
import { effectsOf, NO_EFFECTS, type Effects } from "../src/sim/effects.ts";
import { yearExchange, type EconomySources } from "../src/sim/economy.ts";
import { PEOPLE_MAX } from "../src/sim/humans.ts";
import { Nature, type NatureSources } from "../src/sim/nature.ts";
import { TECHS } from "../src/sim/research.ts";
import { TECH_COUNT } from "../src/sim/researchState.ts";
import type { ThreatState } from "../src/sim/threats.ts";

/** Блок 0 освоил названные технологии, блок 1 ничего. */
function learned(names: string[]): ThreatState {
  const done = new Array<number>(TECH_COUNT * 2).fill(0);
  for (const name of names) {
    const id = TECHS.findIndex((t) => t.name === name);
    assert.ok(id >= 0, `нет технологии: ${name}`);
    done[id] = 1;
  }
  return { research: { done } } as unknown as ThreatState;
}

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 0.01, `${a} вместо ${b}`);

test("эпохи 1-2 дают еды примерно вдвое больше; чужой блок не меняется", () => {
  const all = TECHS.map((t) => t.name);
  near(effectsOf(learned(all.filter((n) => n !== "бережное земледелие")), 0).food, 2.1);
  near(effectsOf(learned(all.filter((n) => n !== "удобрения и химия")), 0).food, 1.9);
  assert.deepEqual(effectsOf(learned(all), 1), NO_EFFECTS);
  assert.deepEqual(effectsOf(undefined, 0), NO_EFFECTS);
});

/** Сколько газов даёт за год одна ячейка с таким блоком. */
function gas(names: string[]): number {
  const threats = learned(names);
  let added = 0;
  yearExchange({
    world: { terrain: [{ landShare: 1 }], regions: [{ block: 0 }], regionOfCell: [0], blocks: [{}] },
    humans: { getState: () => ({ population: [PEOPLE_MAX], raw: [0] }), restore: () => {} },
    landUse: { shareOf: () => 0 },
    soils: { addPollution: () => {} },
    geology: { mine: () => 0 },
    climate: { addGreenhouse: (x: number) => (added += x) },
    vegetation: { stageOf: () => 0 },
    effects: (b: number) => effectsOf(threats, b),
  } as unknown as EconomySources);
  return added;
}

test("уголь сильно увеличивает выбросы, гидро и ветер нет", () => {
  const base = "фабрики и паровой двигатель";
  near(gas([base, "уголь и нефть"]) / gas([base, "гидро- и ветроэнергия"]), 3);
  near(gas([base]) / gas([]), 2);
});

test("урожай, вода и запас еды растут с технологиями", () => {
  const month = (e: Effects) => {
    const nature = new Nature({
      world: { cells: [{ neighbors: [] }], terrain: [{ landShare: 1 }], regions: [{ block: 0, cells: [0] }] },
      climate: {
        temperature: [20],
        precipitation: [100],
        getState: () => ({ recT: new Array(12).fill(20), recP: new Array(12).fill(100) }),
      },
      water: { isRiver: () => true, flowOf: () => 0, lakeOf: () => 0, groundOf: () => 0 },
      soils: { fertilityOf: () => 100 },
      vegetation: { stageOf: () => 4, topSpecies: () => [] },
      animals: { populationOf: () => 0 },
      geology: { reserveOf: () => 0 },
      humans: { populationOf: () => PEOPLE_MAX },
      landUse: { shareOf: () => 0.5 },
      effects: () => e,
    } as unknown as NatureSources);
    nature.stepMonth();
    return nature;
  };
  const before = month({ ...NO_EFFECTS });
  const after = month({ ...NO_EFFECTS, food: 2, water: 2, stock: 6 });
  assert.ok(after.foodRateOf(0) > before.foodRateOf(0));
  assert.ok(after.waterRateOf(0) > before.waterRateOf(0));
  near(before.stockMonthsOf(0), 12);
  near(after.stockMonthsOf(0), 13.5);
});
