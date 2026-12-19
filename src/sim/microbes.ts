// Микробы и грибы (документ «Микробы и грибы», п. 3-4, 8-9, 11).
//
// Устройство в двух словах.
// Отдельные организмы и виды не считаются. В первой версии микробы это три числа 0-100 на ячейку:
//   - разложение: активность разложения органики (только суша);
//   - вклад в плодородие: сколько питательных веществ микробы возвращают почве (только суша);
//     это число читают почвы: чем оно выше, тем быстрее плодородие идёт к потолку своего типа;
//   - планктон: активность водного планктона, основа морской пищевой цепи и корм для рыбы
//     (только там, где есть вода).
// Остальные функциональные группы (азотфиксаторы, симбионты и др.) добавляются после MVP.
//
// Раз в год (микробы идут тем же ритмом, что растения и животные) каждое число медленно
// подтягивается к своей цели, поэтому у состояния есть инерция:
//   - разложение зависит от тепла (при холоде почти стоит, оптимум в тепле), влаги осадков,
//     органики (чем гуще растительный покров, тем больше пищи) и загрязнения почвы (оно угнетает);
//     под льдом разложения почти нет;
//   - вклад в плодородие это разложение, умноженное на долю органики: на голой земле почве
//     почти нечего возвращать;
//   - планктон идёт за температурой воды (лучше всего в прохладной воде) и за местом: на мелководье
//     и у берега его больше, чем в открытом океане; во льду его почти нет.
//
// Нарушение (пожар, рычаги игрока придут позже) снижает активность методом disturb,
// она восстанавливается вместе с условиями (п. 9).
//
// Случайности здесь нет. Все хранимые числа округляются до сотых, чтобы сохранение и загрузка
// не меняли ход мира.

import type { Terrain } from "./terrain.ts";
import { MONTHS_PER_YEAR, type Tick } from "./clock.ts";
import type { Climate } from "./climate.ts";
import type { Hydrology } from "./hydrology.ts";
import type { Ocean } from "./ocean.ts";
import type { FertilitySource, Soils } from "./soils.ts";
import type { Vegetation } from "./vegetation.ts";

export interface MicrobesInput {
  /** Карта: микробы читают высоту и долю суши, ничего в ней не меняют. */
  terrain: Terrain[];
}

/** То, что нельзя восстановить само и поэтому сохраняется. */
export interface MicrobesState {
  /** Активность разложения органики 0-100 (суша). */
  decomposition: number[];
  /** Вклад в плодородие почвы 0-100 (суша). */
  fertility: number[];
  /** Активность водного планктона 0-100 (там, где есть вода). */
  plankton: number[];
}

// ---------- временные значения (уточняются на прототипе) ----------

/** Температура года (°C), ниже которой разложение почти стоит, и температура полной активности. */
const TEMP_COLD = -10;
const TEMP_OPT = 25;
/** Самая низкая доля активности по теплу (даже в холоде что-то идёт). */
const TEMP_FLOOR = 0.05;
/** Осадки за год (мм), при которых влаги хватает полностью, и доля активности при полной засухе. */
const RAIN_FULL = 800;
const RAIN_FLOOR = 0.3;
/** Доля активности на голой земле без органики и прирост от густого покрова. */
const ORGANIC_FLOOR = 0.4;
/** Доля вклада в плодородие при отсутствии органики. */
const FERTILE_FLOOR = 0.25;
/** Под льдом активность этой доли от обычной. */
const ICE_SHARE = 0.02;
/** Полная численность растений в ячейке, по которой считается «органика» (максимум стадии). */
const ORGANIC_FULL = 100;
/** Какая доля разницы до цели проходит за год. */
const RATE = 0.3;
/** Планктон: лучшая температура воды (°C), ширина кривой, доля в открытом океане, доля под льдом. */
const PLANKTON_OPT = 14;
const PLANKTON_WIDTH = 16;
const OPEN_OCEAN_SHARE = 0.6;
const PLANKTON_ICE_SHARE = 0.1;
/** Вода холоднее этого считается замёрзшей (океан показывает замёрзшую воду как -1.8 °C). */
const FROZEN_WATER = -1.5;
/** Глубина (м), до которой море считается мелководьем (шельфом). */
const SHELF_DEPTH = 200;

const clamp = (x: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, x));
const q2 = (x: number): number => {
  const r = Math.round(x * 100) / 100;
  return r === 0 ? 0 : r;
};

type ClimateReader = Pick<Climate, "getState">;
type WaterReader = Pick<Hydrology, "iceOf">;
type OceanReader = Pick<Ocean, "waterTemperature">;
type SoilReader = Pick<Soils, "pollutionOf">;
type VegetationReader = Pick<Vegetation, "totalOf">;
type ClimateRecord = ReturnType<ClimateReader["getState"]>;

export class Microbes implements FertilitySource {
  private readonly terrain: Terrain[];
  private readonly climate: ClimateReader;
  private readonly water: WaterReader;
  private readonly ocean: OceanReader;
  private readonly soils: SoilReader;
  private readonly vegetation: VegetationReader;
  private readonly n: number;
  /** Есть ли в ячейке суша и вода (в начале партии, не меняется). */
  private readonly isLand: boolean[];
  private readonly isWet: boolean[];
  private st: MicrobesState;

  /**
   * Без saved: новый мир, числа равны своим целям по условиям.
   * С saved: продолжение сохранённой партии.
   * Строится после климата, воды, океана, почв и растений.
   */
  constructor(
    input: MicrobesInput,
    climate: ClimateReader,
    water: WaterReader,
    ocean: OceanReader,
    soils: SoilReader,
    vegetation: VegetationReader,
    saved?: MicrobesState,
  ) {
    this.terrain = input.terrain;
    this.climate = climate;
    this.water = water;
    this.ocean = ocean;
    this.soils = soils;
    this.vegetation = vegetation;
    this.n = input.terrain.length;
    this.isLand = input.terrain.map((t) => t.landShare > 0);
    this.isWet = input.terrain.map((t) => t.landShare < 1);
    this.st = saved ? this.copyState(saved) : this.initialState();
  }

  // ---------- чтение ----------

  /** Активность разложения 0-100 (на суше), в море 0. */
  decompositionOf(cellId: number): number {
    return this.st.decomposition[cellId];
  }

  /** Вклад в плодородие 0-100 (на суше), в море 0. Это число читают почвы. */
  fertilityContributionOf(cellId: number): number {
    return this.st.fertility[cellId];
  }

  /** Активность планктона 0-100 (там, где есть вода), на суше 0. */
  planktonOf(cellId: number): number {
    return this.st.plankton[cellId];
  }

  /** Копия состояния для сохранения. */
  getState(): MicrobesState {
    return this.copyState(this.st);
  }

  // ---------- воздействия (пожары и рычаги игрока подключатся позже) ----------

  /**
   * Нарушение: активность почвенных групп падает на долю share (0-1), потом восстанавливается
   * вместе с условиями. Море и неверные числа ничего не меняют.
   */
  disturb(cellId: number, share = 1): void {
    if (!Number.isFinite(share) || share <= 0 || !this.isLand[cellId]) return;
    const k = 1 - Math.min(1, share);
    this.st.decomposition[cellId] = q2(this.st.decomposition[cellId] * k);
    this.st.fertility[cellId] = q2(this.st.fertility[cellId] * k);
  }

  // ---------- часы ----------

  /** Подключается к часам: микробы читают только годовой тик. */
  onTick(tick: Tick): void {
    if (tick.kind === "year") this.stepYear();
  }

  /** Год микробов: каждое число делает шаг к цели. */
  stepYear(): void {
    const rec = this.climate.getState();
    const st = this.st;
    for (let i = 0; i < this.n; i++) {
      if (this.isLand[i]) {
        const t = this.landTargets(i, rec);
        st.decomposition[i] = q2(clamp(st.decomposition[i] + RATE * (t.decomposition - st.decomposition[i]), 0, 100));
        st.fertility[i] = q2(clamp(st.fertility[i] + RATE * (t.fertility - st.fertility[i]), 0, 100));
      }
      if (this.isWet[i]) {
        const target = this.planktonTarget(i);
        st.plankton[i] = q2(clamp(st.plankton[i] + RATE * (target - st.plankton[i]), 0, 100));
      }
    }
  }

  /**
   * Загрузка игры: заменяет состояние на сохранённое (объект остаётся тем же, поэтому глобус его не теряет).
   * Без saved (старое сохранение): числа равны своим целям по условиям.
   * Вызывать после climate.restore, hydrology.restore, soils.restore и vegetation.restore.
   */
  restore(saved: MicrobesState | undefined): void {
    this.st = saved ? this.copyState(saved) : this.initialState();
  }

  // ---------- внутреннее ----------

  private copyState(s: MicrobesState): MicrobesState {
    return { decomposition: s.decomposition.slice(), fertility: s.fertility.slice(), plankton: s.plankton.slice() };
  }

  /** Цели разложения и вклада в плодородие для ячейки с сушей. */
  private landTargets(i: number, rec: ClimateRecord): { decomposition: number; fertility: number } {
    let sumT = 0;
    let rain = 0;
    for (let m = 0; m < MONTHS_PER_YEAR; m++) {
      sumT += rec.recT[i * MONTHS_PER_YEAR + m];
      rain += rec.recP[i * MONTHS_PER_YEAR + m];
    }
    const meanT = sumT / MONTHS_PER_YEAR;
    const heat = clamp((meanT - TEMP_COLD) / (TEMP_OPT - TEMP_COLD), TEMP_FLOOR, 1);
    const wet = RAIN_FLOOR + (1 - RAIN_FLOOR) * clamp(rain / RAIN_FULL, 0, 1);
    const organics = clamp(this.vegetation.totalOf(i) / ORGANIC_FULL, 0, 1);
    const food = ORGANIC_FLOOR + (1 - ORGANIC_FLOOR) * organics;
    const clean = clamp(1 - this.soils.pollutionOf(i) / 100, 0, 1);
    const ice = this.water.iceOf(i) > 0 ? ICE_SHARE : 1;
    const decomposition = clamp(100 * heat * wet * food * clean * ice, 0, 100);
    const fertility = clamp(decomposition * (FERTILE_FLOOR + (1 - FERTILE_FLOOR) * organics), 0, 100);
    return { decomposition, fertility };
  }

  /** Цель планктона для ячейки с водой: от температуры воды и места (шельф или открытый океан). */
  private planktonTarget(i: number): number {
    const wt = this.ocean.waterTemperature(i);
    if (wt === null) return 0;
    const depth = this.isLand[i] ? 0 : Math.max(0, -this.terrain[i].height);
    const shelf = this.isLand[i] || depth <= SHELF_DEPTH;
    const heat = Math.exp(-(((wt - PLANKTON_OPT) / PLANKTON_WIDTH) ** 2));
    const place = shelf ? 1 : OPEN_OCEAN_SHARE;
    const ice = wt <= FROZEN_WATER ? PLANKTON_ICE_SHARE : 1;
    return clamp(100 * heat * place * ice, 0, 100);
  }

  /** Начальное состояние: каждое число равно своей цели по условиям начала партии. */
  private initialState(): MicrobesState {
    const rec = this.climate.getState();
    const decomposition = new Array<number>(this.n).fill(0);
    const fertility = new Array<number>(this.n).fill(0);
    const plankton = new Array<number>(this.n).fill(0);
    for (let i = 0; i < this.n; i++) {
      if (this.isLand[i]) {
        const t = this.landTargets(i, rec);
        decomposition[i] = q2(t.decomposition);
        fertility[i] = q2(t.fertility);
      }
      if (this.isWet[i]) plankton[i] = q2(this.planktonTarget(i));
    }
    return { decomposition, fertility, plankton };
  }
}

const isNumArray = (x: unknown, length: number): x is number[] =>
  Array.isArray(x) && x.length === length && x.every((v) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 100);

/** Проверка сохранённого состояния микробов. Возвращает его или null, если оно повреждено. */
export function validateMicrobesState(raw: unknown, cellCount: number): MicrobesState | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!isNumArray(r.decomposition, cellCount)) return null;
  if (!isNumArray(r.fertility, cellCount)) return null;
  if (!isNumArray(r.plankton, cellCount)) return null;
  return { decomposition: r.decomposition.slice(), fertility: r.fertility.slice(), plankton: r.plankton.slice() };
}
