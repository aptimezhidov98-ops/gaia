// Показатели природы для людей, этап 5, кусок 3 («Архитектурный документ», п. 6;
// «Человечество», п. 3 и 6; «План прототипа ядра», п. 7).
//
// Устройство в двух словах. Четыре показателя по регионам:
//   - еда: урожай полей (одна обобщённая культура: площадь, плодородие, тепло и влага этого месяца),
//     пастбища, рыба и охота. Излишки идут в запас региона, без технологий не больше чем на год;
//   - вода: реки, озёра и подземные воды там, где живут люди;
//   - ресурсы: древесина (зрелый и молодой лес) и запас недр;
//   - устойчивость: покров, плодородие и разнообразие растений.
// Природа здесь только читается: модуль не меняет ни природу, ни людей и землю.
// Технологии блока (этап 6) увеличивают урожай, доступную воду и запас еды.
//
// Хранится то, что нельзя восстановить: запас еды и средние за год. Ресурсы и устойчивость
// всегда считаются заново из природы. Хранимые числа округляются.

import type { Animals } from "./animals.ts";
import { BIRD, FISH, LARGE, SMALL } from "./animalsData.ts";
import type { Climate } from "./climate.ts";
import { MONTHS_PER_YEAR } from "./clock.ts";
import type { Geology } from "./geology.ts";
import { PEOPLE_MAX, type Humans } from "./humans.ts";
import type { Hydrology } from "./hydrology.ts";
import { FIELD, WILD, type LandUse } from "./landUse.ts";
import type { Soils } from "./soils.ts";
import type { Vegetation } from "./vegetation.ts";
import type { World } from "./world.ts";
import { NO_EFFECTS, type EffectsOf } from "./effects.ts";

export interface NatureState {
  /** Сколько людей кормит единица «сырой» еды. Подбирается один раз в начале партии. */
  foodScale: number;
  /** Запас еды по регионам, в «человеко-месяцах». */
  stock: number[];
  /** Еда за последний год относительно нужды по регионам (1 = ровно столько, сколько едят). */
  foodRate: number[];
  /** Вода за последний год относительно нужды по регионам. */
  waterRate: number[];
}

export interface NatureSources {
  world: Pick<World, "cells" | "terrain" | "regions">;
  climate: Pick<Climate, "temperature" | "precipitation" | "getState">;
  water: Pick<Hydrology, "isRiver" | "flowOf" | "lakeOf" | "groundOf">;
  soils: Pick<Soils, "fertilityOf">;
  vegetation: Pick<Vegetation, "stageOf" | "topSpecies">;
  animals: Pick<Animals, "populationOf">;
  geology: Pick<Geology, "reserveOf">;
  humans: Pick<Humans, "populationOf">;
  landUse: Pick<LandUse, "shareOf">;
  effects?: EffectsOf;
}

/** Хватает ли людям: нет людей, хватает, туго, нехватка. */
export const NOBODY = -1;
export const ENOUGH = 0;
export const TIGHT = 1;
export const SHORTAGE = 2;

// ---------- временные значения (уточняются на прототипе) ----------

/** Запас еды в начале партии и его предел без технологий, месяцев. */
export const STOCK_MONTHS = 12;
/** Во сколько раз еды на планете в начале партии больше, чем нужно. */
const FOOD_MARGIN = 1.25;
/** Во сколько раз полная вода ячейки превышает нужду полностью заселённой ячейки. */
const WATER_MARGIN = 1.5;
const RATE_MAX = 5;
const PASTURE = 1;
const FOREST = 3;
const PASTURE_WEIGHT = 0.25;
const FISH_WEIGHT = 0.12;
const HUNT_WEIGHT = 0.06;
/** Сток, озеро и подземные воды (мм), при которых каждое по отдельности даёт воды вдоволь. */
const FLOW_FULL = 40;
const STORE_FULL = 500;
const LAKE_NEAR = 200;
const DIVERSITY_FULL = 4;
const LIMIT = 1e15;

const clamp = (x: number, lo = 0, hi = 1): number => Math.max(lo, Math.min(hi, x));
const q3 = (x: number): number => {
  const r = Math.round(x * 1000) / 1000;
  return r === 0 ? 0 : r;
};

export class Nature {
  private readonly src: NatureSources;
  private st: NatureState;
  /** Считаются заново из природы, в сохранение не идут. */
  private wood: number[] = [];
  private ore: number[] = [];
  private stability: number[] = [];
  private woodMax = 0;
  private oreMax = 0;

  /** Строится после людей и землепользования: читает всю природу, людей и доли земли. */
  constructor(sources: NatureSources, saved?: NatureState) {
    this.src = sources;
    this.st = saved ? this.copyState(saved) : this.initialState();
    this.refresh();
  }

  onTick(tick: { kind: string }): void {
    if (tick.kind === "month") this.stepMonth();
  }

  /** Месяц: сбор еды, расход, запас, вода; потом ресурсы и устойчивость. */
  stepMonth(): void {
    const { climate } = this.src;
    this.src.world.regions.forEach((region, r) => {
      let people = 0;
      let food = 0;
      let water = 0;
      for (const i of region.cells) {
        const here = this.src.humans.populationOf(i);
        if (here <= 0) continue;
        people += here;
        food += this.rawFood(i, climate.temperature[i], climate.precipitation[i]);
        water += this.waterSupply(i);
      }
      if (people <= 0) {
        this.st.stock[r] = 0;
        this.st.foodRate[r] = 0;
        this.st.waterRate[r] = 0;
        return;
      }
      const e = this.src.effects?.(region.block) ?? NO_EFFECTS;
      const harvest = food * this.st.foodScale * e.food;
      this.st.stock[r] = Math.round(clamp(this.st.stock[r] + harvest - people, 0, (STOCK_MONTHS + e.stock) * people));
      this.st.foodRate[r] = this.average(this.st.foodRate[r], harvest / people);
      this.st.waterRate[r] = this.average(this.st.waterRate[r], (water * e.water) / people);
    });
    this.refresh();
  }

  // ---------- чтение ----------

  /** На сколько месяцев хватит запаса еды региона. */
  stockMonthsOf(region: number): number {
    const people = this.peopleIn(region);
    return people > 0 ? this.st.stock[region] / people : 0;
  }

  foodRateOf(region: number): number {
    return this.st.foodRate[region];
  }

  waterRateOf(region: number): number {
    return this.st.waterRate[region];
  }

  foodLevelOf(region: number): number {
    if (this.peopleIn(region) <= 0) return NOBODY;
    if (this.stockMonthsOf(region) < 2) return SHORTAGE;
    return this.st.foodRate[region] < 1 ? TIGHT : ENOUGH;
  }

  waterLevelOf(region: number): number {
    if (this.peopleIn(region) <= 0) return NOBODY;
    const rate = this.st.waterRate[region];
    if (rate >= 1) return ENOUGH;
    return rate >= 0.7 ? TIGHT : SHORTAGE;
  }

  /** Древесина региона, 0-100: какая часть суши даёт лес. */
  woodOf(region: number): number {
    return this.wood[region];
  }

  /** Запас недр региона (сумма по ячейкам). */
  oreOf(region: number): number {
    return this.ore[region];
  }

  /** Насколько регион богат ресурсами по сравнению с самым богатым, 0-1. */
  resourceRankOf(region: number): number {
    const wood = this.woodMax > 0 ? this.wood[region] / this.woodMax : 0;
    const ore = this.oreMax > 0 ? this.ore[region] / this.oreMax : 0;
    return (wood + ore) / 2;
  }

  /** Устойчивость экосистем региона, 0-100. */
  stabilityOf(region: number): number {
    return this.stability[region];
  }

  getState(): NatureState {
    return this.copyState(this.st);
  }

  /** Загрузка. Без saved (старое сохранение) запас и средние считаются заново. Вызывать после всех остальных. */
  restore(saved: NatureState | undefined): void {
    this.st = saved ? this.copyState(saved) : this.initialState();
    this.refresh();
  }

  // ---------- внутреннее ----------

  private copyState(s: NatureState): NatureState {
    return {
      foodScale: s.foodScale,
      stock: s.stock.slice(),
      foodRate: s.foodRate.slice(),
      waterRate: s.waterRate.slice(),
    };
  }

  private average(before: number, now: number): number {
    const value = clamp(now, 0, RATE_MAX);
    return q3(before > 0 ? before + (value - before) / MONTHS_PER_YEAR : value);
  }

  private peopleIn(region: number): number {
    let sum = 0;
    for (const i of this.src.world.regions[region].cells) sum += this.src.humans.populationOf(i);
    return sum;
  }

  /** «Сырая» еда ячейки за месяц при такой температуре и осадках. */
  private rawFood(i: number, temperature: number, rain: number): number {
    const { water, soils, landUse, animals, world } = this.src;
    const land = world.terrain[i].landShare;
    const nearWater = water.isRiver(i) || water.lakeOf(i) > LAKE_NEAR;
    const warmth = clamp((temperature - 3) / 12) * clamp((42 - temperature) / 12);
    const moisture = Math.max(clamp(rain / 60), nearWater ? 0.6 : 0);
    const fields = landUse.shareOf(i, FIELD) * clamp(soils.fertilityOf(i) / 100);
    const pasture = landUse.shareOf(i, PASTURE) * PASTURE_WEIGHT;

    // Рыба: своя (реки, озёра, берег) или из соседнего открытого моря, что больше.
    let sea = 0;
    let seaCells = 0;
    for (const n of world.cells[i].neighbors) {
      if (world.terrain[n].landShare > 0) continue;
      sea += animals.populationOf(n, FISH);
      seaCells++;
    }
    const fish = Math.max(animals.populationOf(i, FISH), seaCells > 0 ? sea / seaCells : 0);
    const game = animals.populationOf(i, LARGE) + animals.populationOf(i, SMALL) + animals.populationOf(i, BIRD);
    const wild = FISH_WEIGHT * clamp(fish / 100) + HUNT_WEIGHT * land * clamp(game / 300);
    return land * (fields + pasture) * warmth * moisture + wild;
  }

  /** Сколько людей может напоить ячейка в этом месяце. */
  private waterSupply(i: number): number {
    const { water, world } = this.src;
    const score = water.isRiver(i)
      ? 1
      : clamp(water.flowOf(i) / FLOW_FULL + water.lakeOf(i) / STORE_FULL + water.groundOf(i) / STORE_FULL);
    return WATER_MARGIN * PEOPLE_MAX * world.terrain[i].landShare * score;
  }

  /** Ресурсы и устойчивость: всегда из нынешней природы. */
  private refresh(): void {
    const { world, landUse, vegetation, soils, geology } = this.src;
    this.wood = [];
    this.ore = [];
    this.stability = [];
    for (const region of world.regions) {
      let land = 0;
      let wood = 0;
      let ore = 0;
      let health = 0;
      for (const i of region.cells) {
        const share = world.terrain[i].landShare;
        if (share <= 0) continue;
        land += share;
        ore += geology.reserveOf(i);
        const stage = Math.max(0, vegetation.stageOf(i));
        const forest = stage >= 4 ? 1 : stage === 3 ? 0.6 : 0;
        wood += share * forest * (landUse.shareOf(i, FOREST) + 0.3 * landUse.shareOf(i, WILD));
        const species = vegetation.topSpecies(i, 100).filter((s) => s.amount >= 1).length;
        const fertility = clamp(soils.fertilityOf(i) / 100);
        health += share * (clamp(stage / 4) + fertility + clamp(species / DIVERSITY_FULL)) / 3;
      }
      this.wood.push(land > 0 ? (100 * wood) / land : 0);
      this.ore.push(ore);
      this.stability.push(land > 0 ? (100 * health) / land : 0);
    }
    this.woodMax = Math.max(0, ...this.wood);
    this.oreMax = Math.max(0, ...this.ore);
  }

  /** Начало партии: запас на год, средние по нормальному климату. */
  private initialState(): NatureState {
    const { world, climate, humans } = this.src;
    const rec = climate.getState();
    const people: number[] = [];
    const food: number[] = [];
    const water: number[] = [];
    for (const region of world.regions) {
      let p = 0;
      let f = 0;
      let w = 0;
      for (const i of region.cells) {
        const here = humans.populationOf(i);
        if (here <= 0) continue;
        p += here;
        let year = 0;
        for (let m = 0; m < MONTHS_PER_YEAR; m++) {
          year += this.rawFood(i, rec.recT[i * MONTHS_PER_YEAR + m], rec.recP[i * MONTHS_PER_YEAR + m]);
        }
        f += year / MONTHS_PER_YEAR;
        w += this.waterSupply(i);
      }
      people.push(p);
      food.push(f);
      water.push(w);
    }
    const totalPeople = people.reduce((a, b) => a + b, 0);
    const totalFood = food.reduce((a, b) => a + b, 0);
    const foodScale = totalFood > 0 ? Math.round((FOOD_MARGIN * totalPeople) / totalFood) : 0;
    return {
      foodScale,
      stock: people.map((p) => STOCK_MONTHS * p),
      foodRate: people.map((p, r) => (p > 0 ? q3(clamp((food[r] * foodScale) / p, 0, RATE_MAX)) : 0)),
      waterRate: people.map((p, r) => (p > 0 ? q3(clamp(water[r] / p, 0, RATE_MAX)) : 0)),
    };
  }
}

const isNumArray = (x: unknown, length: number, max: number): x is number[] =>
  Array.isArray(x) &&
  x.length === length &&
  x.every((v) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max);

/** Проверка сохранённых показателей. Возвращает их или null, если они повреждены. */
export function validateNatureState(raw: unknown, regionCount: number): NatureState | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const scale = r.foodScale;
  if (typeof scale !== "number" || !Number.isFinite(scale) || scale < 0 || scale > LIMIT) return null;
  if (!isNumArray(r.stock, regionCount, LIMIT)) return null;
  if (!isNumArray(r.foodRate, regionCount, RATE_MAX)) return null;
  if (!isNumArray(r.waterRate, regionCount, RATE_MAX)) return null;
  return { foodScale: scale, stock: r.stock.slice(), foodRate: r.foodRate.slice(), waterRate: r.waterRate.slice() };
}
