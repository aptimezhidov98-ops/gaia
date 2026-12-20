// Животный мир, кусок 1 (документ «Животный мир», п. 2-4, 6, 8, 12; «План прототипа ядра», п. 6).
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
// Группа возвращается в ячейку, где её не стало, только если она есть у соседа (как у растений).
// Движение между ячейками (годовые миграции, барьеры) и приспособление к температуре придут
// в следующем куске.
//
// Что временно задано нулём или условием (появится позже):
//   влияние животных на растения, пожары и другие события, рычаги игрока, охота и рыболовство
//   человечества, миграции и барьеры, приспособление к температуре.
//
// Случайности здесь нет. Все хранимые числа округляются до сотых, чтобы сохранение и загрузка
// не меняли ход мира.

import type { Cell } from "./grid.ts";
import type { Terrain } from "./terrain.ts";
import { MONTHS_PER_YEAR, type Tick } from "./clock.ts";
import type { Climate } from "./climate.ts";
import type { Hydrology } from "./hydrology.ts";
import type { Microbes } from "./microbes.ts";
import type { Ocean } from "./ocean.ts";
import type { Vegetation } from "./vegetation.ts";
import { BIRD, FISH, GROUPS, GROUP_COUNT, INSECT, LARGE, PREDATOR, SMALL } from "./animalsData.ts";
import { SPECIES, type Form } from "./vegetationData.ts";

export interface AnimalsInput {
  cells: Cell[];
  /** Карта: животные читают высоту и долю суши, ничего в ней не меняют. */
  terrain: Terrain[];
}

/** То, что нельзя восстановить само и поэтому сохраняется. */
export interface AnimalsState {
  /** Численность групп 0-100: ячейка * число групп + номер группы. */
  pop: number[];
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
/** Сколько единиц группа занимает в пустой ячейке за год при распространении 1. */
const SEED_START = 2;
/** Начало партии: сколько раз численность ставится ровно в цель, потом лет прогона. */
const INIT_PASSES = 3;
const SPINUP_YEARS = 30;

const clamp = (x: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, x));
const bell = (x: number, opt: number, width: number): number => Math.exp(-(((x - opt) / width) ** 2));
const q2 = (x: number): number => {
  const r = Math.round(x * 100) / 100;
  return r === 0 ? 0 : r;
};

type ClimateReader = Pick<Climate, "getState">;
type WaterReader = Pick<Hydrology, "isRiver" | "lakeOf" | "iceOf">;
type OceanReader = Pick<Ocean, "waterTemperature">;
type VegetationReader = Pick<Vegetation, "populationOf">;
type MicrobesReader = Pick<Microbes, "planktonOf">;
type ClimateRecord = ReturnType<ClimateReader["getState"]>;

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
  private st: AnimalsState;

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

  /** Копия состояния для сохранения. */
  getState(): AnimalsState {
    return this.copyState(this.st);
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
      this.st.pop[idx] = v < MIN_POP ? 0 : v;
    }
  }

  // ---------- часы ----------

  /** Подключается к часам: животные читают только годовой тик. */
  onTick(tick: Tick): void {
    if (tick.kind === "year") this.stepYear();
  }

  /** Год животных: каждая численность делает шаг к цели. */
  stepYear(): void {
    const rec = this.climate.getState();
    const prev = this.st.pop.slice();
    this.applyYear(rec, prev, this.st.pop);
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

  private copyState(s: AnimalsState): AnimalsState {
    return { pop: s.pop.slice() };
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
   * Записываются в out; там, где группа жить не может, 0.
   */
  private targetsFor(i: number, rec: ClimateRecord, prev: number[], out: number[]): void {
    out.fill(0);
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
      const ice = this.water.iceOf(i) > 0;
      const food = this.plantFood(i);
      const warmth = (g: number): number => bell(tm, GROUPS[g].tOpt, GROUPS[g].tWidth) * (ice ? GROUPS[g].iceShare : 1);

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
    }

    // Рыбы: в морской воде идут за планктоном, в реках и озёрах живёт пресноводная рыба.
    if (this.isWet[i]) {
      const wt = this.ocean.waterTemperature(i);
      if (wt !== null) {
        const frozen = wt <= FROZEN_WATER ? GROUPS[FISH].iceShare : 1;
        out[FISH] = clamp(FISH_PER_PLANKTON * this.microbes.planktonOf(i), 0, 100) * bell(wt, GROUPS[FISH].tOpt, GROUPS[FISH].tWidth) * frozen;
      }
    } else if (this.isLand[i]) {
      const river = this.water.isRiver(i);
      if (river || this.water.lakeOf(i) > FRESH_LAKE_MIN) {
        const frozen = this.water.iceOf(i) > 0 ? GROUPS[FISH].iceShare : 1;
        out[FISH] = clamp(FRESH_FISH_K * (river ? 1 : FRESH_LAKE_SHARE) * bell(tm, GROUPS[FISH].tOpt, GROUPS[FISH].tWidth) * frozen, 0, 100);
      }
    }
  }

  /** Есть ли группа g в соседней ячейке, откуда она может прийти. */
  private seedNearby(cellId: number, g: number, prev: number[]): boolean {
    let candidates = 0;
    for (const w of this.cells[cellId].neighbors) {
      if (g !== FISH && !this.isLand[w]) continue;
      candidates++;
      if (prev[w * GROUP_COUNT + g] >= SEED_MIN) return true;
    }
    return candidates === 0; // остров без соседей: приходит с ветром, по воде или по воздуху
  }

  /**
   * Год: каждая численность идёт к цели. prev: численности прошлого года (из них считаются цели и соседи),
   * pop: куда записывается результат.
   */
  private applyYear(rec: ClimateRecord, prev: number[], pop: number[]): void {
    const targets: number[] = new Array(GROUP_COUNT).fill(0);
    for (let i = 0; i < this.n; i++) {
      this.targetsFor(i, rec, prev, targets);
      for (let g = 0; g < GROUP_COUNT; g++) {
        const idx = i * GROUP_COUNT + g;
        if (g !== FISH && !this.isLand[i]) {
          pop[idx] = 0;
          continue;
        }
        const group = GROUPS[g];
        const target = targets[g];
        const n0 = prev[idx];
        let n1: number;
        if (n0 < MIN_POP) {
          n1 = target > MIN_POP && this.seedNearby(i, g, prev) ? Math.min(target, SEED_START * group.spread) : 0;
        } else if (target >= n0) {
          const up = clamp(group.rate * (1 + (n0 < 0.3 * target ? group.recovery : 0)), 0.01, 1);
          n1 = n0 + up * (target - n0);
        } else {
          const down = clamp(4 / group.life, 0.04, 0.5);
          n1 = n0 - down * (n0 - target);
        }
        n1 = q2(clamp(n1, 0, 100));
        pop[idx] = n1 < MIN_POP ? 0 : n1;
      }
    }
  }

  /** Начальное состояние: численности ставятся в цели по условиям (несколько кругов, чтобы связи устоялись), затем прогон. */
  private initialState(): AnimalsState {
    const rec = this.climate.getState();
    const targets: number[] = new Array(GROUP_COUNT).fill(0);
    let pop = new Array<number>(this.n * GROUP_COUNT).fill(0);
    for (let pass = 0; pass < INIT_PASSES; pass++) {
      const next = new Array<number>(this.n * GROUP_COUNT).fill(0);
      for (let i = 0; i < this.n; i++) {
        this.targetsFor(i, rec, pop, targets);
        for (let g = 0; g < GROUP_COUNT; g++) {
          if (g !== FISH && !this.isLand[i]) continue;
          const v = q2(clamp(targets[g], 0, 100));
          next[i * GROUP_COUNT + g] = v < MIN_POP ? 0 : v;
        }
      }
      pop = next;
    }
    for (let year = 0; year < SPINUP_YEARS; year++) {
      const prev = pop.slice();
      this.applyYear(rec, prev, pop);
    }
    return { pop };
  }
}

/** Проверка сохранённого состояния животных. Возвращает его или null, если оно повреждено. */
export function validateAnimalsState(raw: unknown, cellCount: number): AnimalsState | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const pop = (raw as Record<string, unknown>).pop;
  if (!Array.isArray(pop) || pop.length !== cellCount * GROUP_COUNT) return null;
  if (!pop.every((v) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 100.01)) return null;
  return { pop: pop.slice() };
}
