// Береговые дамбы и речные плотины («Человечество», п. 4 и 10; «Гидрология», п. 5; «Океан», п. 5).
// Этап 6, часть 4б.
//
// Устройство в двух словах.
// Раз в год каждый блок:
//   - содержит свои дамбы из доли средств на защиту: есть деньги, дамба чинится, нет, слабеет и разрушается;
//   - начинает или улучшает не больше одной дамбы, если освоил технологию и понял угрозу:
//     береговая дамба: рост моря, приморский город;
//     речная плотина: наводнения или нехватка воды, город у реки.
// Работающая береговая дамба, пока море не поднялось выше неё, сильно замедляет потерю суши.
// Работающая плотина держит запас воды в озере своей ячейки и понемногу отпускает его в сухое время.
// Дамбы лежат вместе с исследованиями блоков и сохраняются с ними. Случайности нет. Числа временные.

import { INCOME_PER_PERSON } from "./economy.ts";
import { effectsOf } from "./effects.ts";
import type { Humans } from "./humans.ts";
import type { Hydrology } from "./hydrology.ts";
import type { Ocean } from "./ocean.ts";
import { TECHS } from "./research.ts";
import { TECH_COUNT } from "./researchState.ts";
import { knowledgeOf, sharesOf, THREAT_NAMES, type ThreatState } from "./threats.ts";
import type { World } from "./world.ts";

export const COAST = 0;
export const RIVER = 1;
export const LEVEL_MAX = 3;
/** С такого состояния дамба держит. */
export const WORKING = 0.5;

// ---------- временные значения (уточняются на прототипе) ----------
/** Стройка стоит BUILD_COST за уровень, содержание за год UPKEEP_COST за уровень. */
const BUILD_COST = 300;
const UPKEEP_COST = 30;
const NEW_STATE = 0.25;
const REPAIR = 0.25;
const DECAY = 0.1;
/** Какой подъём моря (м) держит дамба каждого уровня. */
const HOLDS = [0, 1, 2, 4];
/** Сколько суши за год теряет ячейка за дамбой (без дамбы до 0.03). */
const SLOW_LOSS = 0.001;
/** Запас плотины на уровень и наполнение из реки за месяц, мм. */
const RESERVOIR = 150;
const FILL = 10;
/** Доля запаса, которую плотина отпускает, когда реки нет. */
const RELEASE = 0.1;
const LAKE_LIMIT = 3000;

export interface Dam {
  cell: number;
  kind: number;
  level: number;
  state: number;
}

const q2 = (x: number): number => Math.round(x * 100) / 100;
const q4 = (x: number): number => Math.round(x * 10000) / 10000;
const clamp = (x: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, x));

export function damsOf(s: ThreatState | undefined): Dam[] {
  const flat = s?.research?.dams ?? [];
  const out: Dam[] = [];
  for (let k = 0; k + 3 < flat.length; k += 4) {
    out.push({ cell: flat[k], kind: flat[k + 1], level: flat[k + 2], state: flat[k + 3] });
  }
  return out;
}

export interface DamSources {
  world: Pick<World, "terrain" | "regions" | "regionOfCell" | "blocks">;
  humans: Pick<Humans, "getState" | "restore">;
  water: Pick<Hydrology, "isRiver">;
  ocean: Pick<Ocean, "seaLevel">;
}

export function damsTick(tick: { kind: string }, src: DamSources): void {
  if (tick.kind !== "year") return;
  const { world, water, ocean } = src;
  const state = src.humans.getState();
  const s = state.threats;
  const r = s?.research;
  if (!s || !r) return;

  const blockOf = (i: number): number => world.regions[world.regionOfCell[i]].block;
  const tech = TECHS.findIndex((t) => t.name === "инженерия водных сооружений");
  const threat = (name: (typeof THREAT_NAMES)[number]): number => THREAT_NAMES.indexOf(name);
  const cities = [...(state.cities?.ids ?? [])].sort((a, b) => state.population[b] - state.population[a] || a - b);
  const dams = damsOf(s);

  for (let b = 0; b < world.blocks.length; b++) {
    let people = 0;
    state.population.forEach((p, i) => {
      if (blockOf(i) === b) people += p;
    });
    let allowance = people * INCOME_PER_PERSON * effectsOf(s, b).income * 12 * sharesOf(s, b).protection;    const pay = (cost: number): boolean => {
      if (cost > allowance || cost > state.funds[b]) return false;
      allowance -= cost;
      state.funds[b] = q2(state.funds[b] - cost);
      return true;
    };

    for (const d of dams) {
      if (blockOf(d.cell) !== b) continue;
      d.state = q2(clamp(pay(UPKEEP_COST * d.level) ? d.state + REPAIR : d.state - DECAY, 0, 1));
    }

    if (r.done[b * TECH_COUNT + tech] !== 1) continue;
    const knows = (name: (typeof THREAT_NAMES)[number]): boolean => knowledgeOf(s, b, threat(name)) >= 1;
    const sea = knows("рост моря");
    const river = knows("наводнение") || knows("нехватка воды");

    // Одна стройка в год, сначала в самых людных городах.
    project: for (const i of cities) {
      if (blockOf(i) !== b) continue;
      const land = world.terrain[i].landShare;
      for (const kind of [COAST, RIVER]) {
        if (kind === COAST ? !(sea && land > 0 && land < 1) : !river) continue;
        const old = dams.find((d) => d.cell === i && d.kind === kind);
        if (!old) {
          if (kind === RIVER && !water.isRiver(i)) continue;
          if (pay(BUILD_COST)) dams.push({ cell: i, kind, level: 1, state: NEW_STATE });
          break project;
        }
        // Улучшают, когда море подбирается к верху дамбы или река у плотины пересохла.
        const short = kind === COAST ? ocean.seaLevel > HOLDS[old.level] * 0.75 : !water.isRiver(i);
        if (old.level < LEVEL_MAX && old.state >= WORKING && short) {
          if (pay(BUILD_COST * (old.level + 1))) old.level += 1;
          break project;
        }
      }
    }
  }

  const flat = dams.filter((d) => d.state > 0).flatMap((d) => [d.cell, d.kind, d.level, d.state]);
  if (flat.length > 0) r.dams = flat;
  else delete r.dams;
  src.humans.restore(state);
}

const working = (s: ThreatState | undefined, kind: number): Dam[] =>
  damsOf(s).filter((d) => d.kind === kind && d.state >= WORKING);

/** Шаг океана (run) с учётом береговых дамб: за дамбой суша уходит намного медленнее. */
export function withCoastDams(
  tick: { kind: string },
  ocean: Pick<Ocean, "getState" | "restore" | "seaLevel">,
  s: ThreatState | undefined,
  run: () => void,
): void {
  const dams = tick.kind === "year" ? working(s, COAST) : [];
  if (dams.length === 0) {
    run();
    return;
  }
  const before = ocean.getState().landShare;
  run();
  const after = ocean.getState();
  let changed = false;
  for (const d of dams) {
    if (ocean.seaLevel > HOLDS[d.level]) continue;
    if (before[d.cell] - after.landShare[d.cell] <= SLOW_LOSS) continue;
    after.landShare[d.cell] = q4(before[d.cell] - SLOW_LOSS);
    changed = true;
  }
  if (changed) ocean.restore(after);
}

/** Месяц воды (run) с учётом плотин: запас плотины не утекает, из реки он понемногу наполняется. */
export function withRiverDams(
  tick: { kind: string },
  water: Pick<Hydrology, "getState" | "restore" | "isRiver">,
  s: ThreatState | undefined,
  run: () => void,
): void {
  const dams = tick.kind === "month" ? working(s, RIVER) : [];
  if (dams.length === 0) {
    run();
    return;
  }
  const before = water.getState();
  const held = dams.map((d) => {
    const share = water.isRiver(d.cell) ? 1 : 1 - RELEASE;
    const keep = q2(Math.min(before.lake[d.cell], RESERVOIR * d.level) * share);
    before.lake[d.cell] = q2(before.lake[d.cell] - keep);
    return keep;
  });
  water.restore(before);
  run();
  const after = water.getState();
  dams.forEach((d, k) => {
    let lake = after.lake[d.cell] + held[k];
    if (water.isRiver(d.cell)) lake += Math.max(0, Math.min(RESERVOIR * d.level - lake, FILL * d.level));
    after.lake[d.cell] = q2(Math.min(LAKE_LIMIT, lake));
  });
  water.restore(after);
}

/** Строки для сведений о ячейке. */
export function damLines(s: ThreatState | undefined, cell: number, seaLevel: number): string[] {
  return damsOf(s)
    .filter((d) => d.cell === cell)
    .map((d) => {
      const name = d.kind === COAST ? "береговая дамба" : "речная плотина";
      const note =
        d.state < WORKING ? " (пока не держит)" : d.kind === COAST && seaLevel > HOLDS[d.level] ? " (море выше дамбы)" : "";
      return `${name}: уровень ${d.level} из ${LEVEL_MAX} · состояние ${Math.round(d.state * 100)}%${note}`;
    });
}
