// Почвы (документ «Почвы», п. 2-6, 9).
//
// Устройство в двух словах.
// Физики почвы нет. У каждой ячейки суши три числа:
//   - тип почвы (чернозём, суглинок, глина, песок, горная): почти постоянный, задаёт потолок
//     плодородия и проницаемость грунта для воды (гидрология читает её отсюда);
//   - плодородие 0-100%: живое число, не выше потолка своего типа;
//   - загрязнение 0-100: растёт от «местного» загрязнения и медленно спадает само.
//
// Раз в год считается эрозия. Скорость потери плодородия берётся из трёх чисел, которые уже есть:
//   крутизна (перепад высот с соседом, куда уходит вода), сток (сколько воды идёт через ячейку)
//   и защита покрова. Часть смытого оседает в соседней ячейке ниже по стоку: склоны беднеют,
//   речные долины со временем становятся плодородными.
//
// Защита покрова: если подключён источник покрова (растительность, setCoverSource), берётся стадия
// растительного покрова; без него остаётся условное число по климату.
//
// Восстановление плодородия: плодородие подтягивается к потолку своего типа. Если подключён источник
// вклада микробов (setFertilitySource), скорость зависит от их активности в ячейке; без него остаётся
// ровная скорость.
//
// Опустынивание (п. 6): смена типа почвы на ступень вниз, чернозём в суглинок, суглинок в песок.
// Решает растительность (долго совпадают низкое плодородие, сухость и голый покров),
// а саму смену делает метод desertify.
//
// Что временно задано заменой (появится позже):
//   - загрязнение: источников пока нет (придёт «местное» загрязнение человечества).
//
// Случайности здесь нет. Все хранимые числа округляются до сотых, чтобы сохранение и загрузка
// не меняли ход мира.

import type { Terrain } from "./terrain.ts";
import { MONTHS_PER_YEAR, type Tick } from "./clock.ts";
import type { Hydrology } from "./hydrology.ts";

export interface SoilsInput {
  /** Карта: почвы читают высоту и долю суши, ничего в ней не меняют. */
  terrain: Terrain[];
}

/** То, что нельзя восстановить само и поэтому сохраняется. */
export interface SoilsState {
  /** Номер типа почвы (SOIL_KINDS), -1: море. */
  type: number[];
  /** Плодородие 0-100%. */
  fertility: number[];
  /** Загрязнение почвы 0-100. */
  pollution: number[];
}

export type SoilKind = "chernozem" | "loam" | "clay" | "sand" | "mountain";

/** Откуда почвы берут защиту от смыва: растительность отдаёт число 0-1 по ячейке. */
export interface CoverSource {
  protectionOf(cellId: number): number;
}

/** Откуда почвы берут вклад микробов в плодородие: число 0-100 по ячейке. */
export interface FertilitySource {
  fertilityContributionOf(cellId: number): number;
}

interface KindInfo {
  name: string;
  /** Потолок плодородия, %. */
  ceiling: number;
  /** Проницаемость грунта 0-1: доля местного стока, уходящая под землю. */
  permeability: number;
}

/** Порядок важен: номер в этом списке хранится в сохранении. */
export const SOIL_KINDS: SoilKind[] = ["chernozem", "loam", "clay", "sand", "mountain"];

const INFO: Record<SoilKind, KindInfo> = {
  chernozem: { name: "чернозём", ceiling: 100, permeability: 0.3 },
  loam: { name: "суглинок", ceiling: 75, permeability: 0.28 },
  clay: { name: "глина", ceiling: 60, permeability: 0.12 },
  sand: { name: "песок", ceiling: 25, permeability: 0.55 },
  mountain: { name: "горная", ceiling: 35, permeability: 0.2 },
};

/** Откуда почвы берут долю полей в ячейке (землепользование): число 0-1. */
export interface FieldSource {
  fieldShareOf(cellId: number): number;
}

/** Ступень вниз при опустынивании. Глина и горная почва не опустыниваются. */const DESERT_NEXT: Partial<Record<SoilKind, SoilKind>> = { chernozem: "loam", loam: "sand" };

export const soilName = (kind: SoilKind): string => INFO[kind].name;

// ---------- временные значения (уточняются на прототипе) ----------

/** Высота, с которой почва считается горной. */
const MOUNTAIN_HEIGHT = 2000;
/** Проницаемость в ячейках моря (гидрология их не читает). */
const PERMEABILITY_SEA = 0.25;
/** Плодородие в начале партии: доля потолка типа. */
const START_SHARE = 0.9;
/** Доля пробела до потолка, которая восстанавливается за год. */
const RECOVERY_RATE = 0.03;
/** Во сколько раз микробы замедляют восстановление при нулевой активности и ускоряют при полной (0.5 и 1.2). */
const MICRO_BASE = 0.5;
const MICRO_RANGE = 0.7;
/** Доля загрязнения, которая спадает сама за год. */
const POLLUTION_DECAY = 0.03;
/** Потеря плодородия за год (пунктов) на самом крутом склоне с полным стоком и без покрова. */
const EROSION_BASE = 3;
/** Перепад высот до соседа (м), при котором склон считается полностью крутым. */
const SLOPE_FULL = 1500;
/** Сток (мм в месяц), при котором смыв полный. */
const FLOW_FULL = 1000;
/** Насколько полный покров снижает смыв (0.9: на 90%). */
const COVER_PROTECTION = 0.9;
/** Какая часть смытого оседает в соседней ячейке ниже по стоку. */
const DEPOSIT_SHARE = 0.5;
/** Потеря плодородия за год (пунктов) в ячейке, целиком занятой полями. */
const FIELD_DRAIN = 1.5;
/** Насколько поля ослабляют защиту покрова от смыва. */
const FIELD_COVER_LOSS = 0.7;
const clamp = (x: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, x));
const q2 = (x: number): number => {
  const r = Math.round(x * 10000) / 10000;  return r === 0 ? 0 : r;
};

/** Тип почвы по среднему климату: средняя температура (°C), средние осадки (мм в месяц), высота (м). */
export function soilKindFor(meanT: number, meanP: number, height: number): SoilKind {
  if (height >= MOUNTAIN_HEIGHT) return "mountain";
  if (meanT < 0) return "clay";
  if (meanP < 25) return "sand";
  if (meanP < 60 && meanT < 22) return "chernozem";
  if (meanP > 140) return "clay";
  return "loam";
}

type ClimateReader = {
  getState(): { normT: number[]; normP: number[] };
};
type WaterReader = Pick<Hydrology, "flowOf" | "directionOf">;

export class Soils {
  private readonly terrain: Terrain[];
  private readonly climate: ClimateReader;
  private readonly n: number;
  private st: SoilsState;
  /** Защита покрова 0-1. Не сохраняется: читается заново каждый год. */
  private cover: number[] = [];
  /** Растительность, если подключена. Без неё защита покрова считается условно по климату. */
  private coverSource: CoverSource | null = null;
  /** Микробы, если подключены. Без них восстановление плодородия идёт ровно. */
  private fertilitySource: FertilitySource | null = null;
  /** Землепользование, если подключено: поля истощают плодородие и хуже защищают от смыва. */
  private fieldSource: FieldSource | null = null;

  /** Подключает (или отключает, если null) источник доли полей. */
  setFieldSource(source: FieldSource | null): void {
    this.fieldSource = source;
  }
  /**
   * Проницаемость грунта по ячейкам: её читает гидрология. Массив один и тот же всю партию,
   * при смене типа почвы он обновляется на месте. В сохранение не входит.
   */
  readonly permeability: number[];

  /**
   * Без saved: новый мир, тип по климату и высоте, плодородие 90% потолка.
   * С saved: продолжение сохранённой партии.
   */
  constructor(input: SoilsInput, climate: ClimateReader, saved?: SoilsState) {
    this.terrain = input.terrain;
    this.climate = climate;
    this.n = input.terrain.length;
    this.permeability = new Array<number>(this.n).fill(PERMEABILITY_SEA);
    this.st = saved ? this.copyState(saved) : this.initialState();
    this.derive();
  }

  // ---------- чтение ----------

  /** Тип почвы или null (море). */
  kindOf(cellId: number): SoilKind | null {
    const t = this.st.type[cellId];
    return t < 0 ? null : SOIL_KINDS[t];
  }

  /** Потолок плодородия типа почвы в ячейке, %. В море 0. */
  ceilingOf(cellId: number): number {
    const k = this.kindOf(cellId);
    return k === null ? 0 : INFO[k].ceiling;
  }

  fertilityOf(cellId: number): number {
    return this.st.fertility[cellId];
  }

  pollutionOf(cellId: number): number {
    return this.st.pollution[cellId];
  }

  /** Копия состояния для сохранения. */
  getState(): SoilsState {
    return this.copyState(this.st);
  }

  // ---------- подключение растительности и микробов ----------

  /** Подключает (или отключает, если null) источник защиты покрова: стадию растительности. */
  setCoverSource(source: CoverSource | null): void {
    this.coverSource = source;
    this.updateCover();
  }

  /** Подключает (или отключает, если null) источник вклада микробов в плодородие. */
  setFertilitySource(source: FertilitySource | null): void {
    this.fertilitySource = source;
  }

  // ---------- воздействия (рычаги игрока и обмен с человечеством подключатся позже) ----------

  /** Меняет плодородие ячейки суши, не выше потолка типа и не ниже нуля. Неверное число ничего не меняет. */
  addFertility(cellId: number, delta: number): void {
    if (!Number.isFinite(delta) || this.st.type[cellId] < 0) return;
    this.st.fertility[cellId] = q2(clamp(this.st.fertility[cellId] + delta, 0, this.ceilingOf(cellId)));
  }

  /** Меняет загрязнение ячейки суши в границах 0-100. Неверное число ничего не меняет. */
  addPollution(cellId: number, delta: number): void {
    if (!Number.isFinite(delta) || this.st.type[cellId] < 0) return;
    this.st.pollution[cellId] = q2(clamp(this.st.pollution[cellId] + delta, 0, 100));
  }

  /**
   * Опустынивание: тип почвы на ступень вниз (чернозём в суглинок, суглинок в песок).
   * Глина, горная почва и море не меняются. Плодородие не остаётся выше нового потолка,
   * проницаемость для воды обновляется на месте. Возвращает true, если тип сменился.
   */
  desertify(cellId: number): boolean {
    const kind = this.kindOf(cellId);
    if (kind === null) return false;
    const next = DESERT_NEXT[kind];
    if (next === undefined) return false;
    this.st.type[cellId] = SOIL_KINDS.indexOf(next);
    this.st.fertility[cellId] = q2(Math.min(this.st.fertility[cellId], INFO[next].ceiling));
    this.permeability[cellId] = INFO[next].permeability;
    return true;
  }

  // ---------- часы ----------

  /** Подключается к часам: почвы читают только годовой тик. water это гидрология (сток и направление). */
  onTick(tick: Tick, water: WaterReader): void {
    if (tick.kind === "year") this.stepYear(water);
  }

  /** Год почв: смыв, оседание ниже по стоку, восстановление, спад загрязнения. */
  stepYear(water: WaterReader): void {
    this.updateCover();
    const n = this.n;
    const st = this.st;
    const loss = new Array<number>(n).fill(0);
    const gain = new Array<number>(n).fill(0);

    for (let i = 0; i < n; i++) {
      if (st.type[i] < 0) continue;
      const d = water.directionOf(i);
      if (d < 0) continue; // впадина: смывать некуда
      const steep = clamp((this.terrain[i].height - this.terrain[d].height) / SLOPE_FULL, 0, 1);
      const flow = clamp(water.flowOf(i) / FLOW_FULL, 0, 1);
      const field = this.fieldSource ? clamp(this.fieldSource.fieldShareOf(i), 0, 1) : 0;
      const cover = this.cover[i] * (1 - FIELD_COVER_LOSS * field);
      const raw = EROSION_BASE * steep * (0.2 + 0.8 * flow) * (1 - COVER_PROTECTION * cover);      const lost = Math.min(st.fertility[i], raw);
      loss[i] = lost;
      if (st.type[d] >= 0) gain[d] += lost * DEPOSIT_SHARE;
    }

    for (let i = 0; i < n; i++) {
      if (st.type[i] < 0) continue;
      const ceiling = this.ceilingOf(i);
      const microFactor = this.fertilitySource
        ? MICRO_BASE + (MICRO_RANGE * clamp(this.fertilitySource.fertilityContributionOf(i), 0, 100)) / 100
        : 1;
      const recovery =
        RECOVERY_RATE * microFactor * Math.max(0, ceiling - st.fertility[i]) * (1 - st.pollution[i] / 100);
      const drain = this.fieldSource ? FIELD_DRAIN * clamp(this.fieldSource.fieldShareOf(i), 0, 1) : 0;
      st.fertility[i] = q2(clamp(st.fertility[i] - loss[i] - drain + recovery + gain[i], 0, ceiling));      // Округление до сотых не должно останавливать спад: у малых значений убавляем хотя бы сотую.
      const decayed = q2(clamp(st.pollution[i] * (1 - POLLUTION_DECAY), 0, 100));
      st.pollution[i] = decayed < st.pollution[i] ? decayed : q2(Math.max(0, st.pollution[i] - 0.01));
    }
  }

  /**
   * Загрузка игры: заменяет состояние на сохранённое (объект и массив проницаемости остаются теми же).
   * Без saved (старое сохранение): тип по климату, плодородие 90% потолка.
   * Вызывать после climate.restore.
   */
  restore(saved: SoilsState | undefined): void {
    this.st = saved ? this.copyState(saved) : this.initialState();
    this.derive();
  }

  // ---------- внутреннее ----------

  /** Из состояния получает проницаемость и защиту покрова. */
  private derive(): void {
    for (let i = 0; i < this.n; i++) {
      const t = this.st.type[i];
      this.permeability[i] = t < 0 ? PERMEABILITY_SEA : INFO[SOIL_KINDS[t]].permeability;
    }
    this.updateCover();
  }

  /**
   * Защита покрова: от растительности, если она подключена; иначе условно по текущему климату
   * (климат медленно сдвигается, поэтому читается каждый год).
   */
  private updateCover(): void {
    if (this.coverSource) {
      for (let i = 0; i < this.n; i++) this.cover[i] = clamp(this.coverSource.protectionOf(i), 0, 1);
      return;
    }
    const norm = this.climate.getState();
    for (let i = 0; i < this.n; i++) {
      const { meanT, meanP } = meanClimate(norm, i);
      // Чем влажнее, тем гуще покров; в холоде он реже.
      this.cover[i] = clamp((0.1 + meanP / 120) * (meanT < -5 ? 0.6 : 1), 0.05, 0.9);
    }
  }

  private initialState(): SoilsState {
    const n = this.n;
    const norm = this.climate.getState();
    const type = new Array<number>(n).fill(-1);
    const fertility = new Array<number>(n).fill(0);
    for (let i = 0; i < n; i++) {
      if (!(this.terrain[i].landShare > 0)) continue;
      const { meanT, meanP } = meanClimate(norm, i);
      const kind = soilKindFor(meanT, meanP, this.terrain[i].height);
      type[i] = SOIL_KINDS.indexOf(kind);
      fertility[i] = q2(INFO[kind].ceiling * START_SHARE);
    }
    return { type, fertility, pollution: new Array<number>(n).fill(0) };
  }

  private copyState(s: SoilsState): SoilsState {
    return { type: s.type.slice(), fertility: s.fertility.slice(), pollution: s.pollution.slice() };
  }
}

function meanClimate(norm: { normT: number[]; normP: number[] }, i: number): { meanT: number; meanP: number } {
  let t = 0;
  let p = 0;
  for (let m = 0; m < MONTHS_PER_YEAR; m++) {
    t += norm.normT[i * MONTHS_PER_YEAR + m];
    p += norm.normP[i * MONTHS_PER_YEAR + m];
  }
  return { meanT: t / MONTHS_PER_YEAR, meanP: p / MONTHS_PER_YEAR };
}

const isNumArray = (x: unknown, length: number, lo: number, hi: number): x is number[] =>
  Array.isArray(x) && x.length === length && x.every((v) => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi);

/** Проверка сохранённого состояния почв. Возвращает его или null, если оно повреждено. */
export function validateSoilsState(raw: unknown, cellCount: number): SoilsState | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!isNumArray(r.type, cellCount, -1, SOIL_KINDS.length - 1)) return null;
  if (!isNumArray(r.fertility, cellCount, 0, 100)) return null;
  if (!isNumArray(r.pollution, cellCount, 0, 100)) return null;
  const type = r.type;
  const fertility = r.fertility as number[];
  const pollution = r.pollution as number[];
  for (let i = 0; i < cellCount; i++) {
    if (!Number.isInteger(type[i])) return null;
    if (type[i] < 0) {
      if (fertility[i] !== 0 || pollution[i] !== 0) return null;
    } else if (fertility[i] > INFO[SOIL_KINDS[type[i]]].ceiling) return null;
  }
  return { type: type.slice(), fertility: fertility.slice(), pollution: pollution.slice() };
}
