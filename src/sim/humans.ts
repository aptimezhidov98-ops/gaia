// Люди и блоки человечества, кусок 1 («Человечество», п. 2-3; «План прототипа ядра», п. 7).
//
// Устройство в двух словах.
// Здесь только то, что нужно, чтобы люди и блоки появились в мире:
//   - число людей в каждой ячейке;
//   - состояние каждого блока: склонность по шести направлениям технологий, сырьё, средства.
// Люди пока не растут и не двигаются: им нужны еда и вода, а это следующие куски этапа 5.
// Сырьё и средства блоков пока равны нулю: их считает экономика (кусок 6).
//
// Число людей в начале партии зависит от места: мягкое тепло, вода (осадки, река или озеро) и
// плодородная почва дают больше людей; во льду и в сильный холод людей нет; чем меньше суши
// в береговой ячейке, тем меньше людей. В море людей нет.
//
// Склонность блока (п. 2): шесть чисел 0-1, 0.5 это нейтрально. Задаётся один раз в начале партии:
//   - по карте блока: горы тянут к энергии и промышленности, низины к сельскому хозяйству и воде,
//     берег к освоению новых сред; остальные три направления нейтральны;
//   - плюс небольшой разброс от seed партии, чтобы блоки с похожей географией не были близнецами.
// После этого склонность не меняется и хранится в сохранении.
//
// Случайность только через Rng, отдельным генератором от seed: общий генератор партии не трогается.
// Все хранимые числа округляются, чтобы сохранение и загрузка не меняли ход мира.

import { copyCities, validateCities, type CityState } from "./cities.ts";
import { copyThreats, newThreats, validateThreats, type ThreatState } from "./threats.ts";
import type { Climate } from "./climate.ts";import { MONTHS_PER_YEAR } from "./clock.ts";
import type { Hydrology } from "./hydrology.ts";
import { Rng } from "./random.ts";
import type { Soils } from "./soils.ts";
import { isCoastal } from "./terrain.ts";
import type { World } from "./world.ts";

/** Шесть направлений технологий («Человечество», п. 9.1). */
export const DIRECTION_NAMES = [
  "сельское хозяйство и вода",
  "энергия и промышленность",
  "строительство и города",
  "транспорт и связь",
  "наука и медицина",
  "освоение новых сред",
] as const;
export const DIRECTION_COUNT = DIRECTION_NAMES.length;
export const AGRICULTURE = 0;
export const ENERGY = 1;
export const CONSTRUCTION = 2;
export const TRANSPORT = 3;
export const SCIENCE = 4;
export const FRONTIER = 5;

export interface HumansState {
  /** Число людей в каждой ячейке (целые числа). */
  population: number[];
  /** Склонность блоков: по шесть чисел 0-1 на блок, подряд по блокам. */
  inclination: number[];
  /** Сырьё каждого блока (пока ноль). */
  raw: number[];
  /** Средства каждого блока (пока ноль). */
  funds: number[];
  /** Города (появляются после первого подсчёта). */
  cities?: CityState;
  threats?: ThreatState;}

// ---------- временные значения (уточняются на прототипе) ----------

/** Сколько людей в полностью пригодной ячейке, целиком занятой сушей. */
export const PEOPLE_MAX = 100000;
/** Лучшая годовая температура для жизни (°C) и на сколько градусов от неё людей становится ноль. */
const TEMP_BEST = 15;
const TEMP_REACH = 25;
/** Осадки за год (мм), при которых воды хватает полностью. */
const RAIN_GOOD = 600;
/** Рядом река или озеро (озеро больше этого запаса, мм): воды не меньше этой доли. */
const LAKE_MIN = 200;
const WATER_NEAR = 0.8;
/** Предельное число людей в ячейке при проверке сохранения. */
const POPULATION_LIMIT = 1_000_000_000;
/** Предел для сырья и средств при проверке сохранения. */
const STOCK_LIMIT = 1e15;

/** Склонность: нейтраль, наибольшее смещение по карте и наибольший разброс от seed. */
const NEUTRAL = 0.5;
const MAP_REACH = 0.3;
export const INCLINATION_JITTER = 0.1;
/** Высота (м), с которой земля считается горной, и до которой низиной. */
const MOUNTAIN_HEIGHT = 2000;
const LOWLAND_HEIGHT = 600;
/** Поправка к seed, чтобы генератор склонностей не повторял другие генераторы партии. */
const SEED_SALT = 0x9e3779b9;

const clamp = (x: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, x));
const q2 = (x: number): number => {
  const r = Math.round(x * 100) / 100;
  return r === 0 ? 0 : r;
};

type WorldView = Pick<World, "cells" | "terrain" | "regionOfCell" | "regions" | "blocks">;
type ClimateReader = Pick<Climate, "getState">;
type WaterReader = Pick<Hydrology, "isRiver" | "lakeOf" | "iceOf">;
type SoilReader = Pick<Soils, "fertilityOf">;
type ClimateRecord = ReturnType<ClimateReader["getState"]>;

export class Humans {
  private readonly world: WorldView;
  private readonly climate: ClimateReader;
  private readonly water: WaterReader;
  private readonly soils: SoilReader;
  private readonly n: number;
  private readonly blockCount: number;
  /** Блок каждой ячейки (через её регион). */
  private readonly blockOfCell: number[];
  private seed: number;
  private st: HumansState;

  /**
   * Без saved: новый мир, люди расставлены по условиям, склонности заданы по карте и seed.
   * С saved: продолжение сохранённой партии.
   * Строится после климата, воды и почв.
   */
  constructor(
    world: WorldView,
    seed: number,
    climate: ClimateReader,
    water: WaterReader,
    soils: SoilReader,
    saved?: HumansState,
  ) {
    this.world = world;
    this.seed = seed;
    this.climate = climate;
    this.water = water;
    this.soils = soils;
    this.n = world.terrain.length;
    this.blockCount = world.blocks.length;
    this.blockOfCell = world.regionOfCell.map((r) => world.regions[r].block);
    this.st = saved ? this.copyState(saved) : this.initialState();
  }

  // ---------- чтение ----------

  /** Число людей в ячейке. */
  populationOf(cellId: number): number {
    return this.st.population[cellId];
  }

  /** Число людей в регионе. */
  regionPopulationOf(regionId: number): number {
    let sum = 0;
    for (const c of this.world.regions[regionId].cells) sum += this.st.population[c];
    return sum;
  }

  /** Число людей в блоке. */
  blockPopulationOf(block: number): number {
    let sum = 0;
    for (let i = 0; i < this.n; i++) if (this.blockOfCell[i] === block) sum += this.st.population[i];
    return sum;
  }

  /** Число людей на всей планете. */
  totalPopulation(): number {
    let sum = 0;
    for (let i = 0; i < this.n; i++) sum += this.st.population[i];
    return sum;
  }

  /** Склонность блока к направлению технологий (0-1, 0.5 нейтрально). */
  inclinationOf(block: number, direction: number): number {
    return this.st.inclination[block * DIRECTION_COUNT + direction];
  }

  /** Номер направления, к которому блок тянется сильнее всего (при равенстве меньший номер). */
  leaningOf(block: number): number {
    let best = 0;
    for (let d = 1; d < DIRECTION_COUNT; d++) {
      if (this.inclinationOf(block, d) > this.inclinationOf(block, best)) best = d;
    }
    return best;
  }

  /** Название направления, к которому блок тянется сильнее всего. */
  leaningNameOf(block: number): string {
    return DIRECTION_NAMES[this.leaningOf(block)];
  }

  /** Сырьё блока (пока ноль, считает экономика). */
  rawOf(block: number): number {
    return this.st.raw[block];
  }

  /** Средства блока (пока ноль, считает экономика). */
  fundsOf(block: number): number {
    return this.st.funds[block];
  }

  /** Знание блоков об угрозах (меняется на месте). */
  threatState(): ThreatState {
    return (this.st.threats ??= newThreats(this.blockCount));
  }
  /** Копия состояния для сохранения. */
  getState(): HumansState {
    return this.copyState(this.st);
  }

  // ---------- загрузка ----------

  /**
   * Загрузка игры: заменяет состояние на сохранённое (объект остаётся тем же, поэтому глобус его не теряет).
   * Без saved (старое сохранение): люди и склонности строятся заново по условиям и seed сохранения.
   * Вызывать после climate.restore, hydrology.restore и soils.restore.
   */
  restore(saved: HumansState | undefined, seed: number = this.seed): void {
    this.seed = seed;
    this.st = saved ? this.copyState(saved) : this.initialState();
  }

  // ---------- внутреннее ----------

  private copyState(s: HumansState): HumansState {
    return {
      population: s.population.slice(),
      inclination: s.inclination.slice(),
      raw: s.raw.slice(),
      funds: s.funds.slice(),
      ...(s.cities ? { cities: copyCities(s.cities) } : {}),
      ...(s.threats ? { threats: copyThreats(s.threats) } : {}),
    };  }

  /** Сколько людей живёт в ячейке в начале партии. */
  private populationTarget(i: number, rec: ClimateRecord): number {
    const land = this.world.terrain[i].landShare;
    if (land <= 0) return 0;
    if (this.water.iceOf(i) > 0) return 0;
    let sumT = 0;
    let rain = 0;
    for (let m = 0; m < MONTHS_PER_YEAR; m++) {
      sumT += rec.recT[i * MONTHS_PER_YEAR + m];
      rain += rec.recP[i * MONTHS_PER_YEAR + m];
    }
    const meanT = sumT / MONTHS_PER_YEAR;
    const warmth = clamp(1 - Math.abs(meanT - TEMP_BEST) / TEMP_REACH, 0, 1);
    const rainy = clamp(rain / RAIN_GOOD, 0, 1);
    const nearWater = this.water.isRiver(i) || this.water.lakeOf(i) > LAKE_MIN;
    const wet = Math.max(rainy, nearWater ? WATER_NEAR : 0);
    const soil = clamp(this.soils.fertilityOf(i) / 100, 0, 1);
    return PEOPLE_MAX * land * warmth * wet * soil;
  }

  /** Склонности всех блоков: по карте блока плюс разброс от seed. */
  private buildInclination(): number[] {
    const { terrain, cells } = this.world;
    const lands = new Array<number>(this.blockCount).fill(0);
    const mountains = new Array<number>(this.blockCount).fill(0);
    const lowlands = new Array<number>(this.blockCount).fill(0);
    const coasts = new Array<number>(this.blockCount).fill(0);
    let landTotal = 0;
    let mountainTotal = 0;
    let lowlandTotal = 0;
    let coastTotal = 0;
    for (let i = 0; i < this.n; i++) {
      const t = terrain[i];
      if (t.landShare <= 0) continue;
      const b = this.blockOfCell[i];
      const isMountain = t.height >= MOUNTAIN_HEIGHT;
      const isLowland = t.height < LOWLAND_HEIGHT;
      const isCoast = isCoastal(t) || cells[i].neighbors.some((w) => terrain[w].landShare === 0);
      lands[b]++;
      landTotal++;
      if (isMountain) {
        mountains[b]++;
        mountainTotal++;
      }
      if (isLowland) {
        lowlands[b]++;
        lowlandTotal++;
      }
      if (isCoast) {
        coasts[b]++;
        coastTotal++;
      }
    }
    const planetMountain = landTotal > 0 ? mountainTotal / landTotal : 0;
    const planetLowland = landTotal > 0 ? lowlandTotal / landTotal : 0;
    const planetCoast = landTotal > 0 ? coastTotal / landTotal : 0;
    const shift = (share: number, planet: number): number => clamp(share - planet, -MAP_REACH, MAP_REACH);

    // Отдельный генератор: общий генератор партии этим не трогается.
    const rng = new Rng((this.seed ^ SEED_SALT) >>> 0);
    const out: number[] = [];
    for (let b = 0; b < this.blockCount; b++) {
      const has = lands[b] > 0;
      const mountainShift = has ? shift(mountains[b] / lands[b], planetMountain) : 0;
      const lowlandShift = has ? shift(lowlands[b] / lands[b], planetLowland) : 0;
      const coastShift = has ? shift(coasts[b] / lands[b], planetCoast) : 0;
      for (let d = 0; d < DIRECTION_COUNT; d++) {
        let base = NEUTRAL;
        if (d === ENERGY) base += mountainShift;
        else if (d === AGRICULTURE) base += lowlandShift;
        else if (d === FRONTIER) base += coastShift;
        const jitter = (rng.next() * 2 - 1) * INCLINATION_JITTER;
        out.push(q2(clamp(base + jitter, 0, 1)));
      }
    }
    return out;
  }

  /** Начальное состояние: люди по условиям, склонности по карте и seed, сырьё и средства ноль. */
  private initialState(): HumansState {
    const rec = this.climate.getState();
    const population = new Array<number>(this.n).fill(0);
    for (let i = 0; i < this.n; i++) population[i] = Math.round(this.populationTarget(i, rec));
    return {
      population,
      inclination: this.buildInclination(),
      raw: new Array<number>(this.blockCount).fill(0),
      funds: new Array<number>(this.blockCount).fill(0),
    };
  }
}

const isNumArray = (x: unknown, length: number, max: number, integer: boolean): x is number[] =>
  Array.isArray(x) &&
  x.length === length &&
  x.every((v) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max && (!integer || Number.isInteger(v)));

/** Проверка сохранённого состояния людей и блоков. Возвращает его или null, если оно повреждено. */
export function validateHumansState(raw: unknown, cellCount: number, blockCount: number): HumansState | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!isNumArray(r.population, cellCount, POPULATION_LIMIT, true)) return null;
  if (!isNumArray(r.inclination, blockCount * DIRECTION_COUNT, 1, false)) return null;
  if (!isNumArray(r.raw, blockCount, STOCK_LIMIT, false)) return null;
  if (!isNumArray(r.funds, blockCount, STOCK_LIMIT, false)) return null;
    const cities = r.cities === undefined ? undefined : validateCities(r.cities, cellCount);
  if (cities === null) return null;
  const threats = r.threats === undefined ? undefined : validateThreats(r.threats, blockCount);
  if (threats === null) return null;  return {
    population: r.population.slice(),
    inclination: r.inclination.slice(),
    raw: r.raw.slice(),
    funds: r.funds.slice(),
    ...(cities ? { cities } : {}),
    ...(threats ? { threats } : {}),  };
}
