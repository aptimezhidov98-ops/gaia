// Экономика блоков и обмен с природой, этап 5, кусок 6 («Архитектурный документ», п. 5;
// «Человечество», п. 6 и 11; «План прототипа ядра», п. 7).
//
// Устройство в двух словах.
// Каждый месяц люди:
//   - забирают воду из озёр и подземных вод (там, где в ячейке нет реки);
//   - пачкают землю («местное» загрязнение), у городов сильнее;
//   - дают блоку средства; часть средств идёт на очистку самой грязной земли блока.
// Раз в год:
//   - добывают из недр и берут древесину из хозяйственного леса: это сырьё блока;
//   - дают «выбросы», которые растят парниковые газы.
// Технологии блока (этап 6) меняют доход, добычу, загрязнение и выбросы.
// Землепользование природа уже читает сама (landUse), здесь его передавать не нужно.
//
// Своего состояния нет: средства и сырьё лежат у людей, вода, почвы и недра у природы.
// Случайности нет. Числа временные, уточняются на прототипе.

import type { Climate } from "./climate.ts";
import type { Geology } from "./geology.ts";
import { PEOPLE_MAX, type Humans } from "./humans.ts";
import type { Hydrology } from "./hydrology.ts";
import { FORESTRY, WILD, type LandUse } from "./landUse.ts";
import type { Soils } from "./soils.ts";
import type { Vegetation } from "./vegetation.ts";
import type { World } from "./world.ts";
import { restorationShare } from "./threats.ts";
import { NO_EFFECTS, type EffectsOf } from "./effects.ts";

export interface EconomySources {
  world: Pick<World, "terrain" | "regions" | "regionOfCell" | "blocks">;
  humans: Pick<Humans, "populationOf" | "getState" | "restore">;
  landUse: Pick<LandUse, "shareOf">;
  soils: Pick<Soils, "pollutionOf" | "addPollution">;
  water: Pick<Hydrology, "isRiver" | "getState" | "restore">;
  geology: Pick<Geology, "mine" | "reserveOf">;
  climate: Pick<Climate, "addGreenhouse">;
  vegetation: Pick<Vegetation, "stageOf">;
  effects?: EffectsOf;
}

// ---------- временные значения (уточняются на прототипе) ----------

/** Средства от одного человека в месяц (без технологий). */
export const INCOME_PER_PERSON = 0.001;
/** Доли средств (на этапе 6 начнут двигаться от оценки угроз). Пока тратится только восстановление. */
export const SHARES = { protection: 0.2, research: 0.2, restoration: 0.1, development: 0.5 } as const;
/** Загрязнение за месяц в полностью заселённой ячейке; в городе вдвое больше. */
const DIRT_FULL = 0.02;
const CITY_DIRT = 2;
/** Забор воды за месяц в полностью заселённой ячейке, мм. */
const WATER_FULL = 1.5;
/** Наибольшая плотность людей, которую учитывают вода и загрязнение. */
const CROWD_MAX = 3;
/** Добыча за год из запаса недр на 100 тысяч человек. */
const ORE_FULL = 0.03;
/** Сырьё за единицу добытого и за год с целой ячейки хозяйственного леса. */
const RAW_PER_ORE = 100;
const RAW_PER_FOREST = 10;
/** Парниковые газы за год на 100 тысяч человек. */
const EMISSION_FULL = 0.000005;
/** Очистка: с какого загрязнения берутся, сколько снимают в ячейке за месяц и сколько стоит пункт. */
const CLEAN_FROM = 2;
const CLEAN_STEP = 0.03;
const CLEAN_COST = 200;
/** Загрязнение, при котором его вклад в давление на природу полный. */
const DIRT_PRESSURE_FULL = 20;

const clamp = (x: number, lo = 0, hi = 1): number => Math.max(lo, Math.min(hi, x));
const q2 = (x: number): number => {
  const r = Math.round(x * 100) / 100;
  return r === 0 ? 0 : r;
};

export function economyTick(tick: { kind: string }, src: EconomySources): void {
  if (tick.kind === "month") monthExchange(src);
  else if (tick.kind === "year") yearExchange(src);
}

/** Плотность людей: 1 это полностью заселённая суша ячейки. */
function crowdOf({ world, humans }: Pick<EconomySources, "world" | "humans">, i: number): number {
  const land = world.terrain[i].landShare;
  return land > 0 ? clamp(humans.populationOf(i) / (PEOPLE_MAX * land), 0, CROWD_MAX) : 0;
}

const blockOfCell = (world: EconomySources["world"], i: number): number =>
  world.regions[world.regionOfCell[i]].block;

export function monthExchange(src: EconomySources): void {
  const { world, humans, soils, water } = src;
  const n = world.terrain.length;
  const state = humans.getState();
  const cities = new Set(state.cities?.ids ?? []);
  const store = water.getState();
  const income = new Array<number>(world.blocks.length).fill(0);
  const dirty: number[][] = world.blocks.map(() => []);

  for (let i = 0; i < n; i++) {
    if (!(world.terrain[i].landShare > 0)) continue;
    const block = blockOfCell(world, i);
    const people = state.population[i];
    if (people > 0) {
      const crowd = crowdOf(src, i);
      // Вода: река покрывает забор сама; иначе сначала озеро, потом подземные воды.
      if (!water.isRiver(i)) {
        const need = WATER_FULL * crowd;
        const fromLake = Math.min(store.lake[i], need);
        const fromGround = Math.min(store.ground[i], need - fromLake);
        store.lake[i] = q2(store.lake[i] - fromLake);
        store.ground[i] = q2(store.ground[i] - fromGround);
      }
      const e = src.effects?.(block) ?? NO_EFFECTS;
      soils.addPollution(i, DIRT_FULL * crowd * (cities.has(i) ? CITY_DIRT : 1) * e.dirt);
      income[block] += people * INCOME_PER_PERSON * e.income;
    }
    if (soils.pollutionOf(i) >= CLEAN_FROM) dirty[block].push(i);
  }
  water.restore(store);

  // Средства блока и очистка: сначала самая грязная земля, пока хватает доли на восстановление.
  for (let b = 0; b < world.blocks.length; b++) {
    let budget = income[b] * restorationShare(state.threats, b);
    let spent = 0;
    dirty[b].sort((x, y) => soils.pollutionOf(y) - soils.pollutionOf(x) || x - y);
    for (const i of dirty[b]) {
      const cost = CLEAN_STEP * CLEAN_COST;
      if (budget < cost) break;
      soils.addPollution(i, -CLEAN_STEP);
      budget -= cost;
      spent += cost;
    }
    state.funds[b] = q2(Math.max(0, state.funds[b] + income[b] - spent));
  }
  humans.restore(state);
}

export function yearExchange(src: EconomySources): void {
  const { world, humans, landUse, soils, geology, climate, vegetation } = src;
  const state = humans.getState();
  const raw = new Array<number>(world.blocks.length).fill(0);
  let total = 0;

  for (let i = 0; i < world.terrain.length; i++) {
    const land = world.terrain[i].landShare;
    const people = state.population[i];
    if (!(land > 0) || people <= 0) continue;
    const block = blockOfCell(world, i);
    const e = src.effects?.(block) ?? NO_EFFECTS;
    total += people * e.emission;
    // Недра: маленькие посёлки не добывают (меньше сотой запаса за год).
    const wanted = q2((ORE_FULL * e.ore * people) / PEOPLE_MAX);
    const taken = wanted > 0 ? geology.mine(i, wanted) : 0;
    if (taken > 0) soils.addPollution(i, taken);
    const stage = vegetation.stageOf(i);
    const forest = stage >= 4 ? 1 : stage === 3 ? 0.6 : 0;
    raw[block] += taken * RAW_PER_ORE + land * landUse.shareOf(i, FORESTRY) * forest * RAW_PER_FOREST;
  }

  for (let b = 0; b < world.blocks.length; b++) state.raw[b] = q2(state.raw[b] + raw[b]);
  humans.restore(state);
  climate.addGreenhouse((EMISSION_FULL * total) / PEOPLE_MAX);
}

// ---------- для концовок («Концепция и план разработки», п. 6.1). Игроку не показывается ----------

/** Доля дикой суши на планете, 0-1, с весом по площади суши ячейки. */
export function wildShare({ world, landUse }: Pick<EconomySources, "world" | "landUse">): number {
  let land = 0;
  let wild = 0;
  world.terrain.forEach((t, i) => {
    if (!(t.landShare > 0)) return;
    land += t.landShare;
    wild += t.landShare * landUse.shareOf(i, WILD);
  });
  return land > 0 ? wild / land : 0;
}

/**
 * Давление человечества на природу, 0-1: занятая земля (половина веса), загрязнение почв,
 * выбросы, забор воды и добыча. Три последних пока растут вместе с плотностью людей,
 * различаться начнут с технологиями.
 */
export function humanPressure(src: Pick<EconomySources, "world" | "humans" | "landUse" | "soils" | "geology">): number {
  const { world, landUse, soils, geology } = src;
  let land = 0;
  let sum = 0;
  world.terrain.forEach((t, i) => {
    if (!(t.landShare > 0)) return;
    land += t.landShare;
    const crowd = clamp(crowdOf(src, i));
    const used = 1 - landUse.shareOf(i, WILD);
    const dirt = clamp(soils.pollutionOf(i) / DIRT_PRESSURE_FULL);
    const mining = geology.reserveOf(i) > 0 ? crowd : 0;
    sum += t.landShare * clamp(0.5 * used + 0.2 * dirt + 0.1 * crowd + 0.1 * crowd + 0.1 * mining);
  });
  return land > 0 ? sum / land : 0;
}
