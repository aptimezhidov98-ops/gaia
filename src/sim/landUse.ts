// Землепользование, кусок 2 («Человечество», п. 5; «Архитектурный документ», п. 2 и 5; «План прототипа ядра», п. 7).
//
// Устройство в двух словах.
// В каждой ячейке суши хранятся доли пяти категорий земли: дикая природа, пастбища, поля,
// хозяйственный лес, город. Сумма долей равна единице (вся суша ячейки). У береговой ячейки суша
// делится на прибрежную полосу (около пятой части) и глубь, и доли хранятся отдельно для каждой части.
// В море долей нет (нули).
//
// Начало партии. Доли никто не задаёт руками, они считаются из людей и почвы:
//   - «насыщенность» ячейки: сколько людей в ней живёт, делённое на то, сколько могло бы жить;
//   - город появляется только там, где людей много;
//   - поля занимают места, где людям нужна еда: чем больше людей и чем беднее почва, тем их больше;
//   - пастбища и хозяйственный лес идут за людьми послабее, лес ещё и за плодородием;
//   - остальное дикая природа.
// Людей в береговой ячейке делим между полосой и глубью по площади, поэтому в начале партии доли у
// полосы и глубины одинаковы; различаться они начнут, когда рост моря будет забирать сушу сначала из полосы.
//
// Что землепользование делает с остальными системами (подключается в main.ts):
//   - растения и животные живут на дикой природе, а ещё в хозяйственном лесу и на пастбищах (там
//     места меньше); поля и город их вытесняют пропорционально своей доле (habitatOf);
//   - почвы читают долю полей (fieldShareOf): поля истощают плодородие и хуже защищают от смыва.
//
// Доли пока не двигаются сами: рост и убыль придут в следующих кусках этапа 5.
//
// Случайности здесь нет. Все хранимые числа округляются до тысячных, чтобы сохранение и загрузка
// не меняли ход мира.

import { PEOPLE_MAX, type Humans } from "./humans.ts";
import type { Soils } from "./soils.ts";
import type { World } from "./world.ts";

/** Номера категорий земли (порядок хранится в сохранении). */
export const WILD = 0;
export const PASTURE = 1;
export const FIELD = 2;
export const FORESTRY = 3;
export const CITY = 4;

export const CATEGORY_NAMES: readonly string[] = ["дикая природа", "пастбища", "поля", "хозяйственный лес", "город"];
export const CATEGORY_COUNT = CATEGORY_NAMES.length;

/** Какая часть суши береговой ячейки приходится на прибрежную полосу («Архитектурный документ», п. 2). */
export const STRIP_SHARE = 0.2;

/** Часть береговой ячейки: прибрежная полоса или глубь. У небереговой ячейки есть только глубь (вся суша). */
export type LandPart = "strip" | "deep";

/** То, что нельзя восстановить само и поэтому сохраняется. */
export interface LandUseState {
  /** Доли категорий в глуби береговой ячейки или во всей суше небереговой: ячейка * 5 + категория. */
  deep: number[];
  /** Доли категорий в прибрежной полосе, тот же порядок. У небереговых ячеек нули. */
  strip: number[];
}

/** Что читают растения и животные. */
export interface LandUseReader {
  /**
   * Сколько места на суше ячейки остаётся виду или группе: сумма долей категорий, умноженных на
   * веса weights (по одному на категорию, порядок как у номеров категорий), от 0 до 1.
   */
  habitatOf(cellId: number, weights: readonly number[]): number;
}

// ---------- временные значения (уточняются на прототипе) ----------

/** Город: наибольшая доля суши и насыщенность, с которой он появляется. */
const CITY_MAX = 0.1;
const CITY_FROM = 0.5;
/** Поля: сколько земли нужно при полной насыщенности на плодородной почве, потолок доли и наименьшая учитываемая плодородность. */
const FIELD_NEED = 0.6;
const FIELD_CAP = 0.7;
const FERT_MIN = 0.3;
/** Пастбища: сколько земли нужно при полной насыщенности и потолок доли. */
const PASTURE_NEED = 0.3;
const PASTURE_CAP = 0.2;
/** Хозяйственный лес: доля при полной насыщенности и плодородной почве. */
const FORESTRY_NEED = 0.12;
/** Всего людьми занято не больше этой доли суши: хоть что-то всегда остаётся диким. */
const USED_MAX = 0.9;
/** Допуск при проверке суммы долей в сохранении. */
const SUM_TOLERANCE = 0.0025;

const clamp = (x: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, x));
const q3 = (x: number): number => {
  const r = Math.round(x * 1000) / 1000;
  return r === 0 ? 0 : r;
};

type WorldView = Pick<World, "terrain">;
type PeopleReader = Pick<Humans, "populationOf">;
type SoilReader = Pick<Soils, "fertilityOf">;

export class LandUse implements LandUseReader {
  private readonly terrain: WorldView["terrain"];
  private readonly people: PeopleReader;
  private readonly soils: SoilReader;
  private readonly n: number;
  /** Есть ли в ячейке суша и береговая ли она (по карте в начале партии, не меняется). */
  private readonly land: boolean[];
  private readonly coastal: boolean[];
  private st: LandUseState;

  /**
   * Без saved: новый мир, доли считаются из числа людей и плодородия почвы.
   * С saved: продолжение сохранённой партии.
   * Строится после людей и почв.
   */
  constructor(world: WorldView, people: PeopleReader, soils: SoilReader, saved?: LandUseState) {
    this.terrain = world.terrain;
    this.people = people;
    this.soils = soils;
    this.n = world.terrain.length;
    this.land = world.terrain.map((t) => t.landShare > 0);
    this.coastal = world.terrain.map((t) => t.landShare > 0 && t.landShare < 1);
    this.st = saved ? this.copyState(saved) : this.initialState();
  }

  // ---------- чтение ----------

  /** Береговая ли ячейка (и суша, и вода): у неё доли хранятся отдельно для полосы и глуби. */
  isCoastalCell(cellId: number): boolean {
    return this.coastal[cellId];
  }

  /** Доля категории в одной части ячейки (в небереговой ячейке полоса всегда ноль). */
  shareOfPart(cellId: number, part: LandPart, category: number): number {
    const source = part === "strip" ? this.st.strip : this.st.deep;
    return source[cellId * CATEGORY_COUNT + category];
  }

  /** Доля категории во всей суше ячейки (полоса и глубь с учётом их площади). В море ноль. */
  shareOf(cellId: number, category: number): number {
    const k = cellId * CATEGORY_COUNT + category;
    const deep = this.st.deep[k];
    if (!this.coastal[cellId]) return deep;
    return STRIP_SHARE * this.st.strip[k] + (1 - STRIP_SHARE) * deep;
  }

  /** Доля полей во всей суше ячейки (читают почвы). */
  fieldShareOf(cellId: number): number {
    return this.shareOf(cellId, FIELD);
  }

  /** Категория, которой в ячейке больше всего (при равенстве меньший номер), или -1, если суши нет. */
  dominantOf(cellId: number): number {
    if (!this.land[cellId]) return -1;
    let best = 0;
    let bestShare = this.shareOf(cellId, 0);
    for (let c = 1; c < CATEGORY_COUNT; c++) {
      const share = this.shareOf(cellId, c);
      if (share > bestShare) {
        best = c;
        bestShare = share;
      }
    }
    return best;
  }

  habitatOf(cellId: number, weights: readonly number[]): number {
    if (!this.land[cellId]) return 1;
    let sum = 0;
    for (let c = 0; c < CATEGORY_COUNT; c++) sum += this.shareOf(cellId, c) * weights[c];
    return clamp(sum, 0, 1);
  }

  /**
   * Сколько людей живёт в части ячейки: по площади (в полосе около пятой части).
   * В небереговой ячейке все люди в глуби.
   */
  peopleIn(cellId: number, part: LandPart): number {
    const pop = this.people.populationOf(cellId);
    if (!this.coastal[cellId]) return part === "deep" ? pop : 0;
    const strip = Math.round(STRIP_SHARE * pop);
    return part === "strip" ? strip : pop - strip;
  }

  /** Копия состояния для сохранения. */
  getState(): LandUseState {
    return this.copyState(this.st);
  }

  // ---------- загрузка ----------

  /**
   * Загрузка игры: заменяет состояние на сохранённое (объект остаётся тем же, поэтому глобус и другие системы его не теряют).
   * Без saved (старое сохранение): доли считаются заново из людей и почв.
   * Вызывать после humans.restore и soils.restore.
   */
  restore(saved: LandUseState | undefined): void {
    this.st = saved ? this.copyState(saved) : this.initialState();
  }

  // ---------- внутреннее ----------

  private copyState(s: LandUseState): LandUseState {
    return { deep: s.deep.slice(), strip: s.strip.slice() };
  }

  /** Доли пяти категорий для ячейки суши в начале партии (одинаковы для полосы и глуби). */
  private startShares(i: number): number[] {
    const land = this.terrain[i].landShare;
    const crowd = clamp(this.people.populationOf(i) / (PEOPLE_MAX * land), 0, 1);
    const fertile = clamp(this.soils.fertilityOf(i) / 100, 0, 1);
    let city = crowd > CITY_FROM ? (CITY_MAX * (crowd - CITY_FROM)) / (1 - CITY_FROM) : 0;
    let field = Math.min(FIELD_CAP, (FIELD_NEED * crowd) / Math.max(fertile, FERT_MIN));
    let pasture = Math.min(PASTURE_CAP, PASTURE_NEED * crowd);
    let forestry = FORESTRY_NEED * crowd * fertile;
    const used = city + field + pasture + forestry;
    if (used > USED_MAX) {
      const k = USED_MAX / used;
      city *= k;
      field *= k;
      pasture *= k;
      forestry *= k;
    }
    const out = [0, q3(pasture), q3(field), q3(forestry), q3(city)];
    out[WILD] = q3(1 - (out[PASTURE] + out[FIELD] + out[FORESTRY] + out[CITY]));
    return out;
  }

  private initialState(): LandUseState {
    const deep = new Array<number>(this.n * CATEGORY_COUNT).fill(0);
    const strip = new Array<number>(this.n * CATEGORY_COUNT).fill(0);
    for (let i = 0; i < this.n; i++) {
      if (!this.land[i]) continue;
      const shares = this.startShares(i);
      for (let c = 0; c < CATEGORY_COUNT; c++) {
        deep[i * CATEGORY_COUNT + c] = shares[c];
        if (this.coastal[i]) strip[i * CATEGORY_COUNT + c] = shares[c];
      }
    }
    return { deep, strip };
  }
}

/** Массив долей: нужная длина, числа от 0 до 1, у каждой ячейки сумма долей 0 (нет суши) или 1. */
function isShareArray(x: unknown, cellCount: number): x is number[] {
  if (!Array.isArray(x) || x.length !== cellCount * CATEGORY_COUNT) return false;
  if (!x.every((v) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1)) return false;
  for (let i = 0; i < cellCount; i++) {
    let sum = 0;
    for (let c = 0; c < CATEGORY_COUNT; c++) sum += x[i * CATEGORY_COUNT + c];
    if (Math.abs(sum) > SUM_TOLERANCE && Math.abs(sum - 1) > SUM_TOLERANCE) return false;
  }
  return true;
}

/** Проверка сохранённого состояния землепользования. Возвращает его или null, если оно повреждено. */
export function validateLandUseState(raw: unknown, cellCount: number): LandUseState | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!isShareArray(r.deep, cellCount) || !isShareArray(r.strip, cellCount)) return null;
  return { deep: r.deep.slice(), strip: r.strip.slice() };
}
