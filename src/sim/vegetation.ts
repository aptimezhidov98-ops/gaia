// Растительный мир (документ «Растительный мир», п. 2-3, 5-7, 13-14; «Почвы», п. 6).
//
// Устройство в двух словах.
// У каждой ячейки суши есть стадия покрова (голая почва, трава, кустарник, молодой лес,
// зрелый лес) и время, прошедшее с последнего нарушения. Кроме того, у каждого вида хранится
// численность в ячейке (популяция). Стадия и популяции связаны так:
//   - стадия отвечает за развитие и восстановление: когда покров переходит на следующий уровень;
//   - популяции отвечают за состав: какие именно виды растут на этой стадии;
//   - общая численность в ячейке ограничена стадией (на голой почве больших деревьев нет).
//
// Раз в год (п. 14), по условиям прошедшего года (то, что климат записал за год):
//   1. условия ячейки: средняя и тёплая температура, влага (осадки плюс вода рек и озёр),
//      плодородие почвы, лёд;
//   2. стадия: растёт на ступень, когда прошло достаточно лет, условия подходят и рядом есть
//      источник видов; в засуху или холод отступает на ступень. У порога условий небольшой запас
//      (удержаться проще, чем подняться), чтобы покров не мигал из года в год;
//   3. популяции: целевая численность вида зависит от того, насколько ему подходят условия
//      и сколько места даёт стадия; численность идёт к цели со скоростью роста вида, вид
//      занимает соседнюю ячейку, только если он есть рядом;
//   4. счётчик опустынивания; раз в несколько лет (тик «несколько лет») он может сменить тип почвы.
//
// Морские травы и ламинарии живут в ячейках с водой без стадий: их численность идёт за
// температурой воды и глубиной.
//
// Что временно задано нулём или условием (появится позже):
//   сельскохозяйственные культуры и землепользование, пожары и другие события, «местное»
//   загрязнение, рычаги игрока, влияние животных, вклад микробов в плодородие.
//
// Случайности здесь нет. Все хранимые числа округляются, чтобы сохранение и загрузка
// не меняли ход мира.

import type { Cell } from "./grid.ts";
import type { Terrain } from "./terrain.ts";
import { MONTHS_PER_YEAR, type Tick } from "./clock.ts";
import type { Climate } from "./climate.ts";
import type { Hydrology } from "./hydrology.ts";
import type { Ocean } from "./ocean.ts";
import { SOIL_KINDS, type CoverSource, type Soils } from "./soils.ts";
import { SOIL_WEIGHTS, SPECIES, SPECIES_COUNT, type Form, type Species } from "./vegetationData.ts";
import type { LandUseReader } from "./landUse.ts";

/** Какую долю места каждая категория земли оставляет виду этой формы (дикая природа, пастбища, поля, хозяйственный лес, город). Числа временные. */
const HABITAT_WEIGHTS: Record<Form, readonly number[]> = {
  tree: [1, 0, 0, 0.6, 0],
  grass: [1, 0.6, 0, 0, 0],
  shrub: [1, 0, 0, 0, 0],
  moss: [1, 0, 0, 0, 0],
  succulent: [1, 0, 0, 0, 0],
  aquatic: [1, 0, 0, 0, 0],
};
export interface VegetationInput {
  cells: Cell[];
  /** Карта: растения читают высоту и долю суши, ничего в ней не меняют. */
  terrain: Terrain[];
}

/** То, что нельзя восстановить само и поэтому сохраняется. */
export interface VegetationState {
  /** Стадия покрова 0-4, -1: в ячейке нет суши. */
  stage: number[];
  /** Лет с последнего нарушения. */
  age: number[];
  /** Сколько лет подряд (с убылью) совпадают условия опустынивания. */
  desert: number[];
  /** Численность видов: ячейка * число видов + номер вида. */
  pop: number[];
}

export const STAGE_NAMES = ["голая почва", "трава", "кустарник", "молодой лес", "зрелый лес"];
export const STAGE_COUNT = STAGE_NAMES.length;

// ---------- временные значения (уточняются на прототипе) ----------

/** Сколько «мест» даёт стадия (общая численность в ячейке не больше этого). */
export const STAGE_CAPACITY = [3, 40, 55, 80, 100];
const CAPACITY = STAGE_CAPACITY;
/** Защита почвы от смыва по стадии, 0-1. */
const PROTECTION = [0.05, 0.4, 0.6, 0.8, 0.9];
/** Сколько лет с нарушения нужно, чтобы покров дорос до стадии. */
const AGE_REQ = [0, 3, 12, 35, 90];
const AGE_MAX = 1000;
/** Что нужно стадии: влага (мм в год при 10 °C), самый тёплый месяц (°C), плодородие (%). */
const STAGE_REQ = [
  { moist: 0, warm: -Infinity, fert: 0 },
  { moist: 25, warm: 3, fert: 0 },
  { moist: 450, warm: 6, fert: 10 },
  { moist: 650, warm: 10, fert: 20 },
  { moist: 850, warm: 10, fert: 30 },
];
/** Запас при удержании стадии: влаги и плодородия нужно на 15% меньше, тепла на 1.5 °C меньше. */
const KEEP_SLACK = 0.85;
const KEEP_WARM = 1.5;
/** Вода рек и озёр добавляет влаги ячейке (мм в год). */
const WATER_BONUS = 150;
const LAKE_WET = 200;
/** Вес формы вида на каждой стадии (на стадии 0 и 4 ... так задаётся состав). */
const FORM_WEIGHT: Record<Form, number[]> = {
  moss: [1.0, 0.6, 0.5, 0.4, 0.4],
  grass: [0.0, 1.0, 1.0, 0.4, 0.15],
  succulent: [0.0, 1.0, 0.6, 0.2, 0.0],
  shrub: [0.0, 0.5, 1.0, 0.6, 0.35],
  tree: [0.0, 0.0, 0.0, 1.0, 1.0],
  aquatic: [0, 0, 0, 0, 0],
};
/** Сумма весов, при которой ячейка заполнена полностью (иначе заполнена частично). */
const W_FULL = 0.5;
/** Численность вида ниже этого считается нулём. */
const MIN_POP = 0.05;
/** Вид есть рядом, если в соседней ячейке его не меньше этого. */
const SEED_MIN = 1;
/** Сколько единиц вид занимает в пустой ячейке за год при распространении 1. */
const SEED_START = 2;
/** Всего «мест» в воде для морских видов. */
const MARINE_K = 100;
/** Лет прогона для начального состава видов. */
const SPINUP_YEARS = 30;
/** Опустынивание: лет совпадения условий для смены типа, осадки «сухо» (мм в год), низкое плодородие (доля потолка). */
const DESERT_YEARS = 30;
const DESERT_DRY_P = 350;
const DESERT_LOW_FERT = 0.4;

const clamp = (x: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, x));
const q2 = (x: number): number => {
  const r = Math.round(x * 100) / 100;
  return r === 0 ? 0 : r;
};

type ClimateReader = Pick<Climate, "getState">;
type WaterReader = Pick<Hydrology, "isRiver" | "lakeOf" | "iceOf" | "groundOf">;
type OceanReader = Pick<Ocean, "waterTemperature">;
type SoilReader = Pick<Soils, "kindOf" | "fertilityOf" | "ceilingOf" | "desertify">;

/** Условия ячейки суши за прошедший год. */
interface Cond {
  /** Средняя за год и самая тёплая месячная температура. */
  tm: number;
  tw: number;
  /** Осадки за год. */
  pYear: number;
  /** Влага для растений: осадки плюс вода рек и озёр. */
  meff: number;
  fert: number;
  /** Номер типа почвы в SOIL_KINDS. */
  kind: number;
  /** Насколько ячейка «у воды» 0-1 (для видов у воды). */
  wetness: number;
  ice: boolean;
}

export class Vegetation implements CoverSource {
  private readonly cells: Cell[];
  private readonly terrain: Terrain[];
  private readonly climate: ClimateReader;
  private readonly water: WaterReader;
  private readonly ocean: OceanReader;
  private readonly soils: SoilReader;
  private readonly n: number;
  /** Есть ли в ячейке суша (в начале партии, не меняется). */
  private readonly isLand: boolean[];
  /** Есть ли в ячейке вода (в начале партии, не меняется). */
  private readonly isWet: boolean[];
  /** Береговая ячейка: и суша, и вода. */
  private readonly isCoastal: boolean[];
  private st: VegetationState;
  /** Землепользование, если подключено. */
  private landUse: LandUseReader | null = null;

  /** Подключает (или отключает, если null) землепользование. */
  setLandUse(source: LandUseReader | null): void {
    this.landUse = source;
  }
  /**
   * Без saved: новый мир, стадии и виды по условиям, затем прогон нескольких десятков лет.
   * С saved: продолжение сохранённой партии. Строится после климата, воды, океана и почв.
   */
  constructor(
    input: VegetationInput,
    climate: ClimateReader,
    water: WaterReader,
    ocean: OceanReader,
    soils: SoilReader,
    saved?: VegetationState,
  ) {
    this.cells = input.cells;
    this.terrain = input.terrain;
    this.climate = climate;
    this.water = water;
    this.ocean = ocean;
    this.soils = soils;
    this.n = input.cells.length;
    this.isLand = input.terrain.map((t) => t.landShare > 0);
    this.isWet = input.terrain.map((t) => t.landShare < 1);
    this.isCoastal = input.terrain.map((t) => t.landShare > 0 && t.landShare < 1);
    this.st = saved ? this.copyState(saved) : this.initialState();
  }

  // ---------- чтение ----------

  /** Стадия покрова 0-4 или -1 (нет суши). */
  stageOf(cellId: number): number {
    return this.st.stage[cellId];
  }

  stageName(cellId: number): string | null {
    const s = this.st.stage[cellId];
    return s < 0 ? null : STAGE_NAMES[s];
  }

  /** Лет с последнего нарушения. */
  ageOf(cellId: number): number {
    return this.st.age[cellId];
  }

  /** Численность вида (по номеру в SPECIES) в ячейке. */
  populationOf(cellId: number, speciesIndex: number): number {
    return this.st.pop[cellId * SPECIES_COUNT + speciesIndex];
  }

  /** Общая численность наземных (или морских, если marine) видов в ячейке. */
  totalOf(cellId: number, marine = false): number {
    let sum = 0;
    for (let j = 0; j < SPECIES_COUNT; j++) {
      if ((SPECIES[j].habitat === "marine") === marine) sum += this.st.pop[cellId * SPECIES_COUNT + j];
    }
    return q2(sum);
  }

  /** Самые многочисленные виды ячейки: от большего к меньшему (при равенстве по номеру). */
  topSpecies(cellId: number, count: number): { species: Species; amount: number }[] {
    const list: { species: Species; amount: number; j: number }[] = [];
    for (let j = 0; j < SPECIES_COUNT; j++) {
      const amount = this.st.pop[cellId * SPECIES_COUNT + j];
      if (amount >= MIN_POP) list.push({ species: SPECIES[j], amount, j });
    }
    list.sort((a, b) => b.amount - a.amount || a.j - b.j);
    return list.slice(0, count).map(({ species, amount }) => ({ species, amount }));
  }

  /** Защита почвы от смыва по стадии покрова (0-1). Читают почвы. */
  protectionOf(cellId: number): number {
    const s = this.st.stage[cellId];
    return s < 0 ? 0 : PROTECTION[s];
  }

  /** Сколько лет подряд совпадают условия опустынивания. */
  desertYearsOf(cellId: number): number {
    return this.st.desert[cellId];
  }

  /** Копия состояния для сохранения. */
  getState(): VegetationState {
    return this.copyState(this.st);
  }

  // ---------- воздействия (пожары и рычаги игрока подключатся позже) ----------

  /**
   * Нарушение покрова: стадия падает на steps ступеней, время с нарушения обнуляется,
   * численность видов уменьшается вместе с вместимостью стадии. Море и неверные числа ничего не меняют.
   */
  disturb(cellId: number, steps = 1): void {
    const s = this.st.stage[cellId];
    if (s < 0 || !Number.isFinite(steps) || steps <= 0) return;
    const next = Math.max(0, s - Math.floor(steps));
    const k = CAPACITY[next] / CAPACITY[s];
    for (let j = 0; j < SPECIES_COUNT; j++) {
      if (SPECIES[j].habitat === "marine") continue;
      const idx = cellId * SPECIES_COUNT + j;
      const v = q2(this.st.pop[idx] * k);
      this.st.pop[idx] = v < MIN_POP ? 0 : v;
    }
    this.st.stage[cellId] = next;
    this.st.age[cellId] = 0;
  }

  // ---------- часы ----------

  /** Подключается к часам: год (покров, виды) и «несколько лет» (опустынивание). */
  onTick(tick: Tick): void {
    if (tick.kind === "year") this.stepYear();
    else if (tick.kind === "multiyear") this.applyDesertification();
  }

  /** Год растительности. */
  stepYear(): void {
    const conds = this.computeConds();
    this.updateStages(conds);
    this.updatePopulations(conds, this.st.stage, this.st.pop);
    this.updateDesertCounters(conds);
  }

  /** Раз в несколько лет: где опустынивание шло достаточно долго, тип почвы падает на ступень. */
  applyDesertification(): void {
    for (let i = 0; i < this.n; i++) {
      if (this.st.desert[i] < DESERT_YEARS) continue;
      this.soils.desertify(i);
      this.st.desert[i] = 0;
    }
  }

  /**
   * Загрузка игры: заменяет состояние на сохранённое (объект остаётся тем же, поэтому глобус его не теряет).
   * Без saved (старое сохранение): стадии и виды по условиям, затем прогон нескольких десятков лет.
   * Вызывать после climate.restore, hydrology.restore и soils.restore.
   */
  restore(saved: VegetationState | undefined): void {
    this.st = saved ? this.copyState(saved) : this.initialState();
  }

  // ---------- внутреннее ----------

  private copyState(s: VegetationState): VegetationState {
    return { stage: s.stage.slice(), age: s.age.slice(), desert: s.desert.slice(), pop: s.pop.slice() };
  }

  /** Условия каждой ячейки суши по прошедшему году (null: нет суши). */
  private computeConds(): (Cond | null)[] {
    const rec = this.climate.getState();
    const out: (Cond | null)[] = new Array(this.n).fill(null);
    for (let i = 0; i < this.n; i++) {
      if (!this.isLand[i]) continue;
      let sumT = 0;
      let warm = -Infinity;
      let pYear = 0;
      for (let m = 0; m < MONTHS_PER_YEAR; m++) {
        const t = rec.recT[i * MONTHS_PER_YEAR + m];
        sumT += t;
        if (t > warm) warm = t;
        pYear += rec.recP[i * MONTHS_PER_YEAR + m];
      }
      const nearWater = this.water.isRiver(i) || this.water.lakeOf(i) > LAKE_WET;
      const meff = pYear + (nearWater ? WATER_BONUS : 0);
      const kind = this.soils.kindOf(i);
      out[i] = {
        tm: sumT / MONTHS_PER_YEAR,
        tw: warm,
        pYear,
        meff,
        fert: this.soils.fertilityOf(i),
        kind: kind === null ? 0 : SOIL_KINDS.indexOf(kind),
        wetness: nearWater ? 1 : clamp((meff - 900) / 600, 0, 1),
        ice: this.water.iceOf(i) > 0,
      };
    }
    return out;
  }

  /** Самая высокая стадия, которую ячейка может нести. keep: условия для удержания, с запасом. */
  private capStage(c: Cond, keep: boolean): number {
    if (c.ice) return 0;
    const f = clamp(0.6 + 0.04 * c.tm, 0.6, 1.5);
    const slack = keep ? KEEP_SLACK : 1;
    const warmSlack = keep ? KEEP_WARM : 0;
    let s = 0;
    for (let k = 1; k < STAGE_COUNT; k++) {
      const r = STAGE_REQ[k];
      if (c.meff >= r.moist * f * slack && c.tw >= r.warm - warmSlack && c.fert >= r.fert * slack) s = k;
      else break;
    }
    return s;
  }

  /** Есть ли источник видов для стадии s: на кустарник и выше нужен сосед с такой стадией. */
  private hasSource(cellId: number, s: number, stage: number[]): boolean {
    if (s <= 1) return true; // первые травы приходят с ветром и птицами откуда угодно
    let landNeighbors = 0;
    for (const w of this.cells[cellId].neighbors) {
      if (!this.isLand[w]) continue;
      landNeighbors++;
      if (stage[w] >= s) return true;
    }
    return landNeighbors === 0; // остров без соседей по суше: семена приносит море
  }

  private updateStages(conds: (Cond | null)[]): void {
    const old = this.st.stage;
    const next = old.slice();
    const age = this.st.age;
    for (let i = 0; i < this.n; i++) {
      const c = conds[i];
      if (c === null) continue;
      let s = old[i];
      let a = age[i];
      if (s > this.capStage(c, true)) {
        s -= 1;
        a = 0;
      } else if (s < this.capStage(c, false) && a >= AGE_REQ[s + 1] && this.hasSource(i, s + 1, old)) {
        s += 1;
      }
      next[i] = s;
      age[i] = Math.min(AGE_MAX, a + 1);
    }
    this.st.stage = next;
  }

  /** Насколько виду подходят условия 0-1 (температура, влага, почва, плодородие). */
  private suitability(sp: Species, c: Cond): number {
    const tf = Math.exp(-(((c.tm - sp.tOpt) / sp.tWidth) ** 2));
    let wf = 0;
    if (c.meff > 0) {
      const lr = Math.log(c.meff / sp.wOpt);
      wf = lr >= 0 ? Math.exp(-((lr / 1.2) ** 2)) : Math.exp(-((lr / (0.45 + 0.55 * sp.drought)) ** 2));
    }
    const sf = SOIL_WEIGHTS[sp.soil][c.kind];
    const ff = sp.fertNeed <= 0 ? 1 : Math.min(1, c.fert / sp.fertNeed);
    return tf * wf * sf * ff;
  }

  /** Целевая численность наземных видов в ячейке при стадии stage. */
  private landTargets(cellId: number, c: Cond, stage: number, out: number[]): void {
    let sumW = 0;
    const w: number[] = new Array(SPECIES_COUNT).fill(0);
    for (let j = 0; j < SPECIES_COUNT; j++) {
      const sp = SPECIES[j];
      if (sp.habitat === "marine") continue;
      const place = sp.habitat === "land" ? 1 : sp.habitat === "wet" ? c.wetness : this.isCoastal[cellId] ? 1 : 0;
      const form = FORM_WEIGHT[sp.form][stage];
      if (place <= 0 || form <= 0) continue;
      w[j] = this.suitability(sp, c) * sp.comp * form * place;
      sumW += w[j];
    }
    const fill = Math.min(1, sumW / W_FULL);
    for (let j = 0; j < SPECIES_COUNT; j++) {
      if (SPECIES[j].habitat === "marine") continue;
      const room = this.landUse ? this.landUse.habitatOf(cellId, HABITAT_WEIGHTS[SPECIES[j].form]) : 1;
      out[j] = sumW > 0 ? ((CAPACITY[stage] * w[j]) / sumW) * fill * room : 0;    }
  }

  /** Целевая численность морских видов в ячейке с водой: от температуры воды и глубины. */
  private marineTargets(cellId: number, out: number[]): void {
    const wt = this.ocean.waterTemperature(cellId);
    if (wt === null) return;
    const depth = this.isLand[cellId] ? 0 : Math.max(0, -this.terrain[cellId].height);
    let sumW = 0;
    const w: number[] = new Array(SPECIES_COUNT).fill(0);
    for (let j = 0; j < SPECIES_COUNT; j++) {
      const sp = SPECIES[j];
      if (sp.habitat !== "marine") continue;
      const tf = Math.exp(-(((wt - sp.tOpt) / sp.tWidth) ** 2));
      const shallow = this.isLand[cellId] ? 1 : clamp(1 - Math.max(0, depth - 200) / sp.depth, 0, 1);
      w[j] = tf * shallow * sp.comp;
      sumW += w[j];
    }
    const fill = Math.min(1, sumW / W_FULL);
    for (let j = 0; j < SPECIES_COUNT; j++) {
      if (SPECIES[j].habitat !== "marine") continue;
      out[j] = sumW > 0 ? ((MARINE_K * w[j]) / sumW) * fill : 0;
    }
  }

  /** Есть ли вид j в соседней ячейке (учитываются только ячейки, где он может жить). */
  private seedNearby(cellId: number, j: number, pop: number[], marine: boolean): boolean {
    let candidates = 0;
    for (const w of this.cells[cellId].neighbors) {
      if (marine ? !this.isWet[w] : !this.isLand[w]) continue;
      candidates++;
      if (pop[w * SPECIES_COUNT + j] >= SEED_MIN) return true;
    }
    return candidates === 0; // остров без соседей: семена приносит вода или ветер
  }

  /**
   * Год популяций: численность идёт к цели. stage: стадии, по которым считается место.
   * Результат записывается в pop (соседи читаются из значений до этого года).
   */
  private updatePopulations(conds: (Cond | null)[], stage: number[], pop: number[]): void {
    const prev = pop.slice();
    const targets: number[] = new Array(SPECIES_COUNT).fill(0);
    for (let i = 0; i < this.n; i++) {
      const c = conds[i];
      targets.fill(0);
      if (c !== null) this.landTargets(i, c, stage[i], targets);
      if (this.isWet[i]) this.marineTargets(i, targets);
      for (let j = 0; j < SPECIES_COUNT; j++) {
        const sp = SPECIES[j];
        const marine = sp.habitat === "marine";
        const idx = i * SPECIES_COUNT + j;
        if (marine ? !this.isWet[i] : !this.isLand[i]) {
          pop[idx] = 0;
          continue;
        }
        const target = targets[j];
        const n0 = prev[idx];
        let n1: number;
        if (n0 < MIN_POP) {
          n1 = target > MIN_POP && this.seedNearby(i, j, prev, marine) ? Math.min(target, SEED_START * sp.spread) : 0;
        } else if (target >= n0) {
          const up = clamp(sp.rate * (1 + (n0 < 0.3 * target ? sp.recovery : 0)), 0.01, 1);
          n1 = n0 + up * (target - n0);
        } else {
          const down = clamp(4 / sp.life, 0.04, 0.5);
          n1 = n0 - down * (n0 - target);
        }
        n1 = q2(n1);
        pop[idx] = n1 < MIN_POP ? 0 : n1;
      }
    }
  }

  private updateDesertCounters(conds: (Cond | null)[]): void {
    for (let i = 0; i < this.n; i++) {
      const c = conds[i];
      if (c === null) continue;
      const kind = this.soils.kindOf(i);
      const canDesertify = kind === "chernozem" || kind === "loam";
      const lowFertility = this.soils.fertilityOf(i) < DESERT_LOW_FERT * this.soils.ceilingOf(i);
      const dry =
        c.pYear < DESERT_DRY_P || (this.water.groundOf(i) < 5 && this.water.lakeOf(i) < 5 && c.pYear < 600);
      const bare = this.st.stage[i] <= 1;
      const d = this.st.desert[i];
      this.st.desert[i] = canDesertify && lowFertility && dry && bare ? Math.min(AGE_MAX, d + 1) : Math.max(0, d - 1);
    }
  }

  /** Начальное состояние: стадия по условиям, виды по целям, затем прогон нескольких десятков лет. */
  private initialState(): VegetationState {
    const n = this.n;
    const conds = this.computeConds();
    const stage = new Array<number>(n).fill(-1);
    const age = new Array<number>(n).fill(0);
    const desert = new Array<number>(n).fill(0);
    for (let i = 0; i < n; i++) {
      const c = conds[i];
      if (c === null) continue;
      stage[i] = this.capStage(c, false);
      age[i] = AGE_REQ[stage[i]];
    }
    const pop = new Array<number>(n * SPECIES_COUNT).fill(0);
    const targets: number[] = new Array(SPECIES_COUNT).fill(0);
    for (let i = 0; i < n; i++) {
      targets.fill(0);
      const c = conds[i];
      if (c !== null) this.landTargets(i, c, stage[i], targets);
      if (this.isWet[i]) this.marineTargets(i, targets);
      for (let j = 0; j < SPECIES_COUNT; j++) {
        const marine = SPECIES[j].habitat === "marine";
        if (marine ? !this.isWet[i] : !this.isLand[i]) continue;
        const v = q2(targets[j]);
        pop[i * SPECIES_COUNT + j] = v < MIN_POP ? 0 : v;
      }
    }
    for (let year = 0; year < SPINUP_YEARS; year++) this.updatePopulations(conds, stage, pop);
    return { stage, age, desert, pop };
  }
}

const isIntArray = (x: unknown, length: number, lo: number, hi: number): x is number[] =>
  Array.isArray(x) && x.length === length && x.every((v) => Number.isInteger(v) && v >= lo && v <= hi);

/** Проверка сохранённого состояния растительности. Возвращает его или null, если оно повреждено. */
export function validateVegetationState(raw: unknown, cellCount: number): VegetationState | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!isIntArray(r.stage, cellCount, -1, STAGE_COUNT - 1)) return null;
  if (!isIntArray(r.age, cellCount, 0, AGE_MAX)) return null;
  if (!isIntArray(r.desert, cellCount, 0, AGE_MAX)) return null;
  const pop = r.pop;
  if (!Array.isArray(pop) || pop.length !== cellCount * SPECIES_COUNT) return null;
  if (!pop.every((v) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 100.01)) return null;
  return { stage: r.stage.slice(), age: r.age.slice(), desert: r.desert.slice(), pop: pop.slice() };
}
