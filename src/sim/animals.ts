// Животный мир (документ «Животный мир», п. 2-7, 8, 12; «План прототипа ядра», п. 6).
//
// Устройство в двух словах.
// Отдельные животные не считаются. Для каждой ячейки хранится численность 0-100 у каждой из шести
// групп (animalsData.ts): крупные травоядные, мелкие травоядные, хищники, птицы, рыбы, насекомые.
//
// Раз в год (п. 12) каждая численность делает шаг к своей цели. Цель зависит от корма, тепла и
// от тех, кто группу ест; рождаемость задаёт скорость роста, смертность (продолжительность жизни)
// скорость спада, поэтому у каждого числа есть инерция:
//   - крупные травоядные кормятся травой и кустарником (деревья дают мало), мелкие любой
//     растительностью, в том числе лесной;
//   - насекомым нужны растения, тепло и влага, их едят птицы;
//   - птицам нужны насекомые, растения и (у воды) рыба;
//   - хищники живут за счёт травоядных, немного птиц и рыбы, а при нехватке добычи исчезают;
//   - рыбы идут за планктоном (микробы) и температурой воды; в реках и озёрах живёт пресноводная рыба;
//   - хищники снижают численность травоядных, птицы насекомых. Все связи читают состояние
//     прошлого года, поэтому порядок расчёта групп ничего не меняет и колебания затухают.
//
// Расселение (п. 5). После шага к цели группа, которой в ячейке больше, чем ячейка может прокормить,
// переселяет часть излишка к соседям, где есть свободный корм. Пустую ячейку группа занимает, только
// если она есть у соседа. И то и другое идёт через барьеры:
//   - горы (по высоте), пустыни (по малым осадкам), реки (по стоку) замедляют переход, но не закрывают его;
//   - птицы барьеров не знают, насекомые чувствуют слабо, травоядные и хищники полностью;
//   - рыбы ходят только по воде (море, реки, озёра);
//   - океан для наземных групп барьер: на остров без соседей по суше приходят только птицы и насекомые.
//
// Приспособление (п. 7). У каждой популяции хранится сдвиг лучшей температуры. Он медленно тянется
// к местной температуре и ограничен пределом вида. Новые виды не возникают. При переселении
// сдвиг смешивается с местным по численности.
//
// Что временно задано нулём или условием (появится позже):
//   влияние животных на растения, пожары и другие события, рычаги игрока, охота и рыболовство
//   человечества, проходы человечества (тоннели, мосты, города как барьер).
//
// Случайности здесь нет. Все хранимые числа округляются (численности до сотых, сдвиги до тысячных),
// чтобы сохранение и загрузка не меняли ход мира.

import type { Cell } from "./grid.ts";
import type { Terrain } from "./terrain.ts";
import { MONTHS_PER_YEAR, type Tick } from "./clock.ts";
import type { Climate } from "./climate.ts";
import type { Hydrology } from "./hydrology.ts";
import type { Microbes } from "./microbes.ts";
import type { Ocean } from "./ocean.ts";
import type { Vegetation } from "./vegetation.ts";
import { BIRD, FISH, GROUPS, GROUP_COUNT, INSECT, LARGE, MAX_ADAPT, PREDATOR, SMALL } from "./animalsData.ts";
import { SPECIES, type Form } from "./vegetationData.ts";
import type { LandUseReader } from "./landUse.ts";

/** Какую долю места каждая категория земли оставляет наземным животным (дикая природа, пастбища, поля, хозяйственный лес, город). Числа временные. */
const ANIMAL_HABITAT: readonly number[] = [1, 0.6, 0, 0.6, 0];
export interface AnimalsInput {
  cells: Cell[];
  /** Карта: животные читают высоту и долю суши, ничего в ней не меняют. */
  terrain: Terrain[];
}

/** То, что нельзя восстановить само и поэтому сохраняется. */
export interface AnimalsState {
  /** Численность групп 0-100: ячейка * число групп + номер группы. */
  pop: number[];
  /** Сдвиг лучшей температуры популяции, °C: тот же порядок. Нет в сохранениях версии 9: тогда нули. */
  shift?: number[];
}

// ---------- временные значения (уточняются на прототипе) ----------

/** Сколько «растительности» в ячейке считается полным кормом. */
const FORAGE_FULL = 60;
const PLANT_FULL = 60;
const INSECT_PLANT_FULL = 50;
/** Осадки за год (мм), при которых насекомым влаги хватает полностью, и доля при полной засухе. */
const INSECT_RAIN_FULL = 600;
const INSECT_WET_FLOOR = 0.3;
/** Вес кормов крупных травоядных: трава 1, кустарник, мох и суккуленты, деревья. */
const FORAGE_SHRUB = 0.6;
const FORAGE_MOSS = 0.3;
const FORAGE_TREE = 0.1;
/** Вес растений мелких травоядных: деревья дают семена и плоды. */
const SMALL_TREE = 0.4;
/** Насколько хищники давят на травоядных, а птицы на насекомых (при полной численности). */
const PRED_ON_LARGE = 0.45;
const PRED_ON_SMALL = 0.4;
const BIRD_ON_INSECT = 0.35;
/** Корм птиц: вклад насекомых, растений и рыбы. */
const BIRD_INSECT_W = 0.5;
const BIRD_PLANT_W = 0.5;
const BIRD_FISH_W = 0.3;
/** Добыча хищников: веса групп, минимум добычи, при котором хищники вообще живут, доля в численность. */
const PREY_SMALL_W = 0.6;
const PREY_BIRD_W = 0.2;
const PREY_FISH_W = 0.3;
const PREY_MIN = 8;
const PREY_EFFICIENCY = 0.45;
/** Рыба: численность на единицу планктона; пресноводная рыба в реках и озёрах. */
const FISH_PER_PLANKTON = 1.3;
const FRESH_FISH_K = 35;
const FRESH_LAKE_MIN = 200;
const FRESH_LAKE_SHARE = 0.8;
/** Вода холоднее этого считается замёрзшей (океан показывает замёрзшую воду как -1.8 °C). */
const FROZEN_WATER = -1.5;
/** Численность ниже этого считается нулём. */
const MIN_POP = 0.05;
/** Группа есть рядом, если в соседней ячейке её не меньше этого. */
const SEED_MIN = 1;
/** Сколько единиц группа занимает в пустой ячейке за год при распространении 1 и свободном пути. */
const SEED_START = 2;
/** Начало партии: сколько раз численность ставится ровно в цель, потом лет прогона. */
const INIT_PASSES = 3;
const SPINUP_YEARS = 30;

/** Какая доля излишка (сверх того, что ячейка кормит) уходит к соседям за год. */
const MIGRATE_SHARE = 0.5;
/** Самый трудный барьер оставляет проходимости 10%: переход замедляется, но не закрывается. */
const BARRIER_MAX = 0.9;
/** Горы: барьер растёт от этой высоты (м) до полного на другой. */
const MOUNT_FROM = 1200;
const MOUNT_FULL = 3200;
/** Пустыня: осадки за год (мм), ниже которых растёт барьер; при нуле осадков барьер полный. */
const DESERT_RAIN = 300;
/** Река: барьер от этого значения (даже слабая река мешает) до полного при таком стоке (мм в месяц). */
const RIVER_BASE = 0.2;
const RIVER_FLOW_FULL = 2000;

const clamp = (x: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, x));
const bell = (x: number, opt: number, width: number): number => Math.exp(-(((x - opt) / width) ** 2));
const q2 = (x: number): number => {
  const r = Math.round(x * 100) / 100;
  return r === 0 ? 0 : r;
};
const q3 = (x: number): number => {
  const r = Math.round(x * 1000) / 1000;
  return r === 0 ? 0 : r;
};

type ClimateReader = Pick<Climate, "getState">;
type WaterReader = Pick<Hydrology, "isRiver" | "lakeOf" | "iceOf" | "flowOf">;
type OceanReader = Pick<Ocean, "waterTemperature">;
type VegetationReader = Pick<Vegetation, "populationOf">;
type MicrobesReader = Pick<Microbes, "planktonOf">;
type ClimateRecord = ReturnType<ClimateReader["getState"]>;

/** Внутреннее состояние: оба массива всегда есть. */
interface Inner {
  pop: number[];
  shift: number[];
}

/** Сколько в ячейке растений разных жизненных форм (по их численности). */
interface PlantFood {
  grass: number;
  shrub: number;
  moss: number;
  tree: number;
  total: number;
}

export class Animals {
  private readonly cells: Cell[];
  private readonly terrain: Terrain[];
  private readonly climate: ClimateReader;
  private readonly water: WaterReader;
  private readonly ocean: OceanReader;
  private readonly vegetation: VegetationReader;
  private readonly microbes: MicrobesReader;
  private readonly n: number;
  /** Есть ли в ячейке суша и вода (в начале партии, не меняется). */
  private readonly isLand: boolean[];
  private readonly isWet: boolean[];
  /** Номера наземных видов растений по жизненным формам. */
  private readonly grassIdx: number[];
  private readonly shrubIdx: number[];
  private readonly mossIdx: number[];
  private readonly treeIdx: number[];
  private st: Inner;
  /** Землепользование, если подключено. */
  private landUse: LandUseReader | null = null;

  /** Подключает (или отключает, если null) землепользование. */
  setLandUse(source: LandUseReader | null): void {
    this.landUse = source;
  }
  /**
   * Без saved: новый мир, численности по условиям, затем прогон нескольких десятков лет.
   * С saved: продолжение сохранённой партии.
   * Строится после климата, воды, океана, растений и микробов.
   */
  constructor(
    input: AnimalsInput,
    climate: ClimateReader,
    water: WaterReader,
    ocean: OceanReader,
    vegetation: VegetationReader,
    microbes: MicrobesReader,
    saved?: AnimalsState,
  ) {
    this.cells = input.cells;
    this.terrain = input.terrain;
    this.climate = climate;
    this.water = water;
    this.ocean = ocean;
    this.vegetation = vegetation;
    this.microbes = microbes;
    this.n = input.cells.length;
    this.isLand = input.terrain.map((t) => t.landShare > 0);
    this.isWet = input.terrain.map((t) => t.landShare < 1);
    const byForm = (forms: Form[]): number[] => {
      const list: number[] = [];
      SPECIES.forEach((sp, j) => {
        if (sp.habitat !== "marine" && forms.includes(sp.form)) list.push(j);
      });
      return list;
    };
    this.grassIdx = byForm(["grass"]);
    this.shrubIdx = byForm(["shrub"]);
    this.mossIdx = byForm(["moss", "succulent"]);
    this.treeIdx = byForm(["tree"]);
    this.st = saved ? this.copyState(saved) : this.initialState();
  }

  // ---------- чтение ----------

  /** Численность группы (по номеру в GROUPS) в ячейке 0-100. */
  populationOf(cellId: number, group: number): number {
    return this.st.pop[cellId * GROUP_COUNT + group];
  }

  /** Сдвиг лучшей температуры популяции в ячейке, °C (приспособление). */
  shiftOf(cellId: number, group: number): number {
    return this.st.shift[cellId * GROUP_COUNT + group];
  }

  /**
   * Проходимость ячейки для группы 0-1: насколько легко в неё войти. 1 свободно, 0 нельзя
   * (рыбам на сушу без воды, наземным в море). Горы, пустыня и река снижают её до 0.1.
   */
  passabilityOf(cellId: number, group: number): number {
    if (!this.canLive(cellId, group)) return 0;
    if (group === FISH) return 1;
    return 1 - BARRIER_MAX * GROUPS[group].barrier * this.hardnessOf(cellId, this.climate.getState());
  }

  /** Копия состояния для сохранения. */
  getState(): AnimalsState {
    return { pop: this.st.pop.slice(), shift: this.st.shift.slice() };
  }

  // ---------- воздействия (пожары и рычаги игрока подключатся позже) ----------

  /**
   * Нарушение (например, пожар): наземные группы теряют долю share (0-1) своей численности,
   * потом восстанавливаются вместе с условиями; рыбы не страдают. Море и неверные числа ничего не меняют.
   */
  disturb(cellId: number, share = 1): void {
    if (!Number.isFinite(share) || share <= 0 || !this.isLand[cellId]) return;
    const k = 1 - Math.min(1, share);
    for (let g = 0; g < GROUP_COUNT; g++) {
      if (g === FISH) continue;
      const idx = cellId * GROUP_COUNT + g;
      const v = q2(this.st.pop[idx] * k);
      if (v < MIN_POP) {
        this.st.pop[idx] = 0;
        this.st.shift[idx] = 0;
      } else {
        this.st.pop[idx] = v;
      }
    }
  }

  // ---------- часы ----------

  /** Подключается к часам: животные читают только годовой тик. */
  onTick(tick: Tick): void {
    if (tick.kind === "year") this.stepYear();
  }

  /** Год животных: шаг к цели с приспособлением, затем расселение. */
  stepYear(): void {
    const rec = this.climate.getState();
    const prev = this.st.pop.slice();
    const hard = this.hardness(rec);
    const targets = new Array<number>(this.n * GROUP_COUNT).fill(0);
    this.applyYear(rec, prev, this.st.pop, this.st.shift, hard, targets, true);
    this.migrate(this.st.pop, this.st.shift, targets, hard);
  }

  /**
   * Загрузка игры: заменяет состояние на сохранённое (объект остаётся тем же, поэтому глобус его не теряет).
   * Без saved (старое сохранение): численности по условиям, затем прогон нескольких десятков лет.
   * Вызывать после climate.restore, hydrology.restore, vegetation.restore и microbes.restore.
   */
  restore(saved: AnimalsState | undefined): void {
    this.st = saved ? this.copyState(saved) : this.initialState();
  }

  // ---------- внутреннее ----------

  private copyState(s: AnimalsState): Inner {
    return {
      pop: s.pop.slice(),
      shift: s.shift ? s.shift.slice() : new Array<number>(s.pop.length).fill(0),
    };
  }

  /** Может ли группа жить в ячейке: наземные на суше, рыбы только там, где есть вода. */
  private canLive(i: number, g: number): boolean {
    if (g === FISH) return this.isWet[i] || this.water.isRiver(i) || this.water.lakeOf(i) > FRESH_LAKE_MIN;
    return this.isLand[i];
  }

  /** Насколько трудна ячейка для наземных (0 свободно, 1 самый трудный барьер): горы, пустыня или река. */
  private hardnessOf(i: number, rec: ClimateRecord): number {
    if (!this.isLand[i]) return 0;
    let rain = 0;
    for (let m = 0; m < MONTHS_PER_YEAR; m++) rain += rec.recP[i * MONTHS_PER_YEAR + m];
    const mount = clamp((this.terrain[i].height - MOUNT_FROM) / (MOUNT_FULL - MOUNT_FROM), 0, 1);
    const desert = clamp(1 - rain / DESERT_RAIN, 0, 1);
    const river = this.water.isRiver(i)
      ? clamp(RIVER_BASE + ((1 - RIVER_BASE) * this.water.flowOf(i)) / RIVER_FLOW_FULL, 0, 1)
      : 0;
    return Math.max(mount, desert, river);
  }

  private hardness(rec: ClimateRecord): number[] {
    const out = new Array<number>(this.n).fill(0);
    for (let i = 0; i < this.n; i++) out[i] = this.hardnessOf(i, rec);
    return out;
  }

  /** Проходимость при входе в ячейку i для группы g по готовому списку барьеров. */
  private passInto(i: number, g: number, hard: number[]): number {
    if (g === FISH) return 1;
    return 1 - BARRIER_MAX * GROUPS[g].barrier * hard[i];
  }

  /** Растения ячейки суши по жизненным формам. */
  private plantFood(cellId: number): PlantFood {
    const sum = (list: number[]): number => {
      let s = 0;
      for (const j of list) s += this.vegetation.populationOf(cellId, j);
      return s;
    };
    const grass = sum(this.grassIdx);
    const shrub = sum(this.shrubIdx);
    const moss = sum(this.mossIdx);
    const tree = sum(this.treeIdx);
    return { grass, shrub, moss, tree, total: grass + shrub + moss + tree };
  }

  /**
   * Целевые численности всех групп в ячейке по условиям и по численности прошлого года (prev).
   * Записываются в out; там, где группа жить не может, 0. В temps записывается температура, по
   * которой группа оценивает ячейку (для приспособления); NaN, где группы нет.
   */
  private targetsFor(
    i: number,
    rec: ClimateRecord,
    prev: number[],
    shift: number[],
    out: number[],
    temps: number[],
  ): void {
    out.fill(0);
    temps.fill(Number.NaN);
    const base = i * GROUP_COUNT;
    const large = prev[base + LARGE];
    const small = prev[base + SMALL];
    const pred = prev[base + PREDATOR];
    const bird = prev[base + BIRD];
    const fish = prev[base + FISH];
    const insect = prev[base + INSECT];

    let tm = 0;
    let rain = 0;
    if (this.isLand[i]) {
      let sumT = 0;
      for (let m = 0; m < MONTHS_PER_YEAR; m++) {
        sumT += rec.recT[i * MONTHS_PER_YEAR + m];
        rain += rec.recP[i * MONTHS_PER_YEAR + m];
      }
      tm = sumT / MONTHS_PER_YEAR;
      for (const g of [LARGE, SMALL, PREDATOR, BIRD, INSECT]) temps[g] = tm;
      const ice = this.water.iceOf(i) > 0;
      const food = this.plantFood(i);
      const warmth = (g: number): number =>
        bell(tm, GROUPS[g].tOpt + shift[base + g], GROUPS[g].tWidth) * (ice ? GROUPS[g].iceShare : 1);

      const forage = (food.grass + FORAGE_SHRUB * food.shrub + FORAGE_MOSS * food.moss + FORAGE_TREE * food.tree) / FORAGE_FULL;
      out[LARGE] = 100 * clamp(forage, 0, 1) * warmth(LARGE) * (1 - PRED_ON_LARGE * clamp(pred / 100, 0, 1));

      const seeds = (food.grass + food.shrub + food.moss + SMALL_TREE * food.tree) / PLANT_FULL;
      out[SMALL] = 100 * clamp(seeds, 0, 1) * warmth(SMALL) * (1 - PRED_ON_SMALL * clamp(pred / 100, 0, 1));

      const wet = INSECT_WET_FLOOR + (1 - INSECT_WET_FLOOR) * clamp(rain / INSECT_RAIN_FULL, 0, 1);
      out[INSECT] =
        100 * clamp(food.total / INSECT_PLANT_FULL, 0, 1) * wet * warmth(INSECT) * (1 - BIRD_ON_INSECT * clamp(bird / 100, 0, 1));

      const birdFood = BIRD_INSECT_W * (insect / PLANT_FULL) + BIRD_PLANT_W * (food.total / PLANT_FULL) + BIRD_FISH_W * (fish / 100);
      out[BIRD] = 100 * clamp(birdFood, 0, 1) * warmth(BIRD);

      const prey = large + PREY_SMALL_W * small + PREY_BIRD_W * bird + PREY_FISH_W * fish;
      out[PREDATOR] = prey < PREY_MIN ? 0 : clamp(PREY_EFFICIENCY * prey, 0, 100) * warmth(PREDATOR);

      // Землепользование: поля и город вытесняют наземные группы пропорционально своей доле.
      if (this.landUse) {
        const room = this.landUse.habitatOf(i, ANIMAL_HABITAT);
        for (const g of [LARGE, SMALL, PREDATOR, BIRD, INSECT]) out[g] *= room;
      }    }

    // Рыбы: в морской воде идут за планктоном, в реках и озёрах живёт пресноводная рыба.
    const fishOpt = GROUPS[FISH].tOpt + shift[base + FISH];
    if (this.isWet[i]) {
      const wt = this.ocean.waterTemperature(i);
      if (wt !== null) {
        temps[FISH] = wt;
        const frozen = wt <= FROZEN_WATER ? GROUPS[FISH].iceShare : 1;
        out[FISH] = clamp(FISH_PER_PLANKTON * this.microbes.planktonOf(i), 0, 100) * bell(wt, fishOpt, GROUPS[FISH].tWidth) * frozen;
      }
    } else if (this.isLand[i]) {
      const river = this.water.isRiver(i);
      if (river || this.water.lakeOf(i) > FRESH_LAKE_MIN) {
        temps[FISH] = tm;
        const frozen = this.water.iceOf(i) > 0 ? GROUPS[FISH].iceShare : 1;
        out[FISH] = clamp(FRESH_FISH_K * (river ? 1 : FRESH_LAKE_SHARE) * bell(tm, fishOpt, GROUPS[FISH].tWidth) * frozen, 0, 100);
      }
    }
  }

  /**
   * Насколько свободно группа может прийти в пустую ячейку i от соседей (0: прийти неоткуда).
   * Нужен сосед, где группа есть и может жить; барьер ячейки замедляет заселение.
   * Остров без соседей, где группа могла бы жить, заселяют только летающие группы.
   */
  private seedStrength(i: number, g: number, prev: number[], hard: number[]): number {
    let candidates = 0;
    let found = false;
    for (const w of this.cells[i].neighbors) {
      if (!this.canLive(w, g)) continue;
      candidates++;
      if (prev[w * GROUP_COUNT + g] >= SEED_MIN) found = true;
    }
    if (found) return this.passInto(i, g, hard);
    if (candidates === 0 && GROUPS[g].flies) return 1;
    return 0;
  }

  /**
   * Год: каждая численность идёт к цели. prev: численности прошлого года (из них считаются цели и соседи),
   * pop и shift: куда записывается результат. В targetsAll записываются цели всех групп для расселения.
   * adapt: двигать ли сдвиги температуры (в прогоне начала партии выключено).
   */
  private applyYear(
    rec: ClimateRecord,
    prev: number[],
    pop: number[],
    shift: number[],
    hard: number[],
    targetsAll: number[],
    adapt: boolean,
  ): void {
    const targets: number[] = new Array(GROUP_COUNT).fill(0);
    const temps: number[] = new Array(GROUP_COUNT).fill(Number.NaN);
    for (let i = 0; i < this.n; i++) {
      this.targetsFor(i, rec, prev, shift, targets, temps);
      for (let g = 0; g < GROUP_COUNT; g++) {
        const idx = i * GROUP_COUNT + g;
        targetsAll[idx] = targets[g];
        if (g !== FISH && !this.isLand[i]) {
          pop[idx] = 0;
          shift[idx] = 0;
          continue;
        }
        const group = GROUPS[g];
        const target = targets[g];
        const n0 = prev[idx];
        let n1: number;
        if (n0 < MIN_POP) {
          const strength = target > MIN_POP ? this.seedStrength(i, g, prev, hard) : 0;
          n1 = strength > 0 ? Math.min(target, SEED_START * group.spread * strength) : 0;
        } else if (target >= n0) {
          const up = clamp(group.rate * (1 + (n0 < 0.3 * target ? group.recovery : 0)), 0.01, 1);
          n1 = n0 + up * (target - n0);
        } else {
          const down = clamp(4 / group.life, 0.04, 0.5);
          n1 = n0 - down * (n0 - target);
        }
        n1 = q2(clamp(n1, 0, 100));
        pop[idx] = n1 < MIN_POP ? 0 : n1;

        // Приспособление: сдвиг тянется к местной температуре, но не дальше предела вида.
        if (pop[idx] === 0) {
          shift[idx] = 0;
        } else if (adapt && n0 >= SEED_MIN && Number.isFinite(temps[g])) {
          const want = clamp(temps[g] - group.tOpt, -group.adaptMax, group.adaptMax);
          shift[idx] = q3(shift[idx] + group.adaptRate * (want - shift[idx]));
        }
      }
    }
  }

  /**
   * Расселение: группа, которой в ячейке больше цели, отдаёт соседям часть излишка. Соседу достаётся
   * тем больше, чем больше у него свободного корма (цель минус численность) и чем проходимее барьер.
   * Все числа берутся из состояния до расселения, поэтому порядок ячеек ничего не меняет.
   */
  private migrate(pop: number[], shift: number[], targets: number[], hard: number[]): void {
    const size = pop.length;
    const base = pop.slice();
    const outPop = new Array<number>(size).fill(0);
    const inPop = new Array<number>(size).fill(0);
    const inShift = new Array<number>(size).fill(0);
    const weights: number[] = [];
    for (let i = 0; i < this.n; i++) {
      const nb = this.cells[i].neighbors;
      for (let g = 0; g < GROUP_COUNT; g++) {
        const idx = i * GROUP_COUNT + g;
        const surplus = MIGRATE_SHARE * (base[idx] - targets[idx]);
        if (!(surplus >= MIN_POP)) continue;
        weights.length = 0;
        let total = 0;
        for (const w of nb) {
          let wt = 0;
          if (this.canLive(w, g)) {
            const room = targets[w * GROUP_COUNT + g] - base[w * GROUP_COUNT + g];
            if (room > 0) wt = room * this.passInto(w, g, hard);
          }
          weights.push(wt);
          total += wt;
        }
        if (!(total > 0)) continue;
        const out = Math.min(surplus, total);
        outPop[idx] = out;
        for (let k = 0; k < nb.length; k++) {
          if (!(weights[k] > 0)) continue;
          const share = (out * weights[k]) / total;
          const to = nb[k] * GROUP_COUNT + g;
          inPop[to] += share;
          inShift[to] += share * shift[idx];
        }
      }
    }
    for (let idx = 0; idx < size; idx++) {
      const out = outPop[idx];
      const add0 = inPop[idx];
      if (out === 0 && add0 === 0) continue;
      // Пришедших не больше, чем у ячейки свободного корма (несколько источников могли переполнить).
      const add = Math.min(add0, Math.max(0, targets[idx] - base[idx]));
      const f = add0 > 0 ? add / add0 : 0;
      const stay = base[idx] - out;
      const total = stay + add;
      const v = q2(clamp(total, 0, 100));
      if (v < MIN_POP) {
        pop[idx] = 0;
        shift[idx] = 0;
        continue;
      }
      shift[idx] = q3((stay * shift[idx] + f * inShift[idx]) / total);
      pop[idx] = v;
    }
  }

  /** Начальное состояние: численности ставятся в цели по условиям (несколько кругов, чтобы связи устоялись), затем прогон. */
  private initialState(): Inner {
    const rec = this.climate.getState();
    const hard = this.hardness(rec);
    const zeroShift = new Array<number>(this.n * GROUP_COUNT).fill(0);
    const targets: number[] = new Array(GROUP_COUNT).fill(0);
    const temps: number[] = new Array(GROUP_COUNT).fill(Number.NaN);
    let pop = new Array<number>(this.n * GROUP_COUNT).fill(0);
    for (let pass = 0; pass < INIT_PASSES; pass++) {
      const next = new Array<number>(this.n * GROUP_COUNT).fill(0);
      for (let i = 0; i < this.n; i++) {
        this.targetsFor(i, rec, pop, zeroShift, targets, temps);
        for (let g = 0; g < GROUP_COUNT; g++) {
          if (g !== FISH && !this.isLand[i]) continue;
          const v = q2(clamp(targets[g], 0, 100));
          next[i * GROUP_COUNT + g] = v < MIN_POP ? 0 : v;
        }
      }
      pop = next;
    }
    const sink = new Array<number>(this.n * GROUP_COUNT).fill(0);
    for (let year = 0; year < SPINUP_YEARS; year++) {
      const prev = pop.slice();
      this.applyYear(rec, prev, pop, zeroShift, hard, sink, false);
    }
    return { pop, shift: zeroShift };
  }
}

/** Проверка сохранённого состояния животных. Возвращает его или null, если оно повреждено. */
export function validateAnimalsState(raw: unknown, cellCount: number): AnimalsState | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const pop = r.pop;
  if (!Array.isArray(pop) || pop.length !== cellCount * GROUP_COUNT) return null;
  if (!pop.every((v) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 100.01)) return null;
  // Сдвиги температуры: в сохранениях версии 9 их нет, тогда нули.
  let shift: number[];
  if (r.shift === undefined) {
    shift = new Array<number>(pop.length).fill(0);
  } else {
    const s = r.shift;
    if (!Array.isArray(s) || s.length !== pop.length) return null;
    if (!s.every((v) => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= MAX_ADAPT + 0.01)) return null;
    shift = s.slice();
  }
  return { pop: pop.slice(), shift };
}
