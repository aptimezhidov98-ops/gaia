// Гидрология (документ «Гидрология», п. 2-5, 10).
//
// Устройство в двух словах.
// Физики потоков нет. У каждой ячейки суши несколько чисел (в миллиметрах водного слоя на ячейку):
//   - снег, лёд, озеро, подземные воды;
//   - направление стока: сосед, которому ячейка отдаёт воду (самый низкий по высоте);
//   - сглаженный сток и признак «здесь река».
// Реки, озёра и ледники не отдельные объекты, а состояние ячеек: они появляются и исчезают
// вслед за числами.
//
// Что и когда считается (п. 10):
//   - каждый месяц: снег, сток, озёра, подземные воды, реки;
//   - раз в год: лёд (таяние, накопление, переток вниз по склону), уровень моря через океан;
//   - направление стока пересчитывается только когда изменился рельеф.
//
// Вода в месяц, по каждой ячейке суши:
//   осадки идут снегом при температуре ниже нуля, дождём при нуле и выше;
//   снег тает от тепла и идёт в сток; часть воды испаряется (зависит от тепла и сухости воздуха);
//   сток = осадки минус испарение плюс вода, пришедшая сверху (по цепочке ячеек);
//   часть местного стока уходит под землю по проницаемости грунта, подземные воды медленно
//   отдают воду рекам; во впадине, куда воде некуда уйти, копится озеро.
//
// Лёд: растёт из снега, который не растаял за год, тает от тепла выше нуля, лишнее сверх предела
// переливается в ячейку ниже (ледник вытягивается языком вниз). Лёд, ушедший в океан, и растаявший
// лёд поднимают уровень моря, но только по чистой потере запаса ледников за год: пока ледники
// держатся, уровень моря от них не меняется.
//
// В начале партии состояние получается «прогоном»: несколько десятков лет нормального климата
// на тех же правилах, поэтому без игрока реки, озёра и ледники стоят на месте.
//
// Что временно задано нулём или константой (появится позже):
//   проницаемость грунта (потом из типа почвы, документ «Почвы», п. 2), потребление воды растениями,
//   забор воды человечества.
//
// Случайности здесь нет. Все хранимые числа округляются, чтобы сохранение и загрузка
// не меняли ход мира.

import type { Cell } from "./grid.ts";
import type { Terrain } from "./terrain.ts";
import { MONTHS_PER_YEAR, type Tick } from "./clock.ts";
import type { Climate } from "./climate.ts";
import type { Ocean } from "./ocean.ts";

export interface HydrologyInput {
  cells: Cell[];
  /** Карта: гидрология читает высоту и долю суши, ничего в ней не меняет. */
  terrain: Terrain[];
}

/** То, что нельзя восстановить само и поэтому сохраняется. Всё в мм водного слоя на ячейку. */
export interface HydrologyState {
  /** Снег. */
  snow: number[];
  /** Наименьший уровень снега за текущий год (то, что не растаяло): из него растёт лёд. */
  snowMin: number[];
  /** Лёд (ледники и ледяные щиты). */
  ice: number[];
  /** Сумма градусов выше нуля за месяцы текущего года, пока в ячейке был лёд. */
  iceHeat: number[];
  /** Сколько льда растаяло в ячейке за прошлый год. */
  iceMelted: number[];
  /** Вода от таяния льда, которая идёт в сток каждый месяц текущего года, мм в месяц. */
  meltFlow: number[];
  /** Озёра (поверхностный запас). */
  lake: number[];
  /** Подземные воды. */
  ground: number[];
  /** Сглаженный сток ячейки (вместе с водой сверху). */
  flowAvg: number[];
  /** 1: в ячейке река, 0: нет. */
  river: number[];
}

/** Ледник: группа соседних ячеек, где лёд больше нуля (п. 4). */
export interface Glacier {
  cells: number[];
  /** Запас льда, сумма по ячейкам. */
  stock: number;
  /** Сколько растаяло за прошлый год. */
  melt: number;
}

// ---------- временные значения (уточняются на прототипе) ----------

/** Проницаемость грунта 0-1, пока нет почв: доля местного стока, уходящая под землю. */
const PERMEABILITY_DEFAULT = 0.25;
/** Снег тает: мм в месяц на градус выше нуля. */
const SNOW_MELT_K = 25;
/** Испарение: мм в месяц на градус, умноженное на сухость воздуха (1.2 минус влажность). */
const EVAP_K = 7;
const EVAP_MAX = 250;
/** Доля подземных вод, которая уходит в реки за месяц (запас восстанавливается десятилетиями). */
const GROUND_RATE = 0.015;
const GROUND_MAX = 30000;
/** Озеро: при таком запасе оно занимает всю ячейку и испаряется как открытая вода. */
const LAKE_FULL = 800;
const LAKE_MAX = 3000;
/** Доля озера, которая в месяц стекает дальше, если ячейка уже не впадина. */
const LAKE_DRAIN = 0.25;
/** Лёд: предел запаса в ячейке (сверх него лёд переливается вниз), таяние мм на градус-месяц. */
const ICE_CAP = 800000;
const ICE_MELT_K = 500;
/** Реки: порог включения и выключения (разные, чтобы русло не мигало), сглаживание по месяцам. */
const RIVER_ON = 100;
const RIVER_OFF = 70;
const FLOW_SMOOTH = 0.06;
/** Сколько лет нормального климата прогоняется для начального состояния. */
const SPINUP_YEARS = 40;

const SNOW_MAX = 100000;
const FLOW_MAX = 1e7;

const clamp = (x: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, x));
const q2 = (x: number): number => Math.round(x * 100) / 100;

type ClimateReader = Pick<Climate, "temperature" | "humidity" | "precipitation" | "getState">;
type OceanSink = Pick<Ocean, "addMelt">;

export class Hydrology {
  private readonly cells: Cell[];
  private readonly terrain: Terrain[];
  private readonly climate: ClimateReader;
  private readonly ocean: OceanSink;
  private readonly n: number;
  /** Есть ли в ячейке суша (не меняется во время игры). */
  private readonly isLand: boolean[];
  /** Сколько ячеек моря: по ним расходится растаявший лёд в уровень моря. */
  private readonly seaCells: number;
  private st: HydrologyState;
  /** Куда ячейка отдаёт воду: номер соседа, -1: впадина (воде некуда идти). Для моря -1. */
  private dir: number[] = [];
  /** Ячейки суши от самой высокой к самой низкой: так вода считается сверху вниз. */
  private order: number[] = [];
  /** Высоты, по которым построено направление стока. */
  private routedHeights: number[] = [];
  /** Испарение текущего месяца (для озёр). Не сохраняется: считается заново. */
  private evap: number[];

  /**
   * Проницаемость грунта по ячейкам. Пока почв нет, везде одна. Когда появятся почвы,
   * их тип заполнит это поле (документ «Почвы», п. 2). В сохранение не входит.
   */
  permeability: number[];

  /**
   * Без saved: новый мир, состояние получается прогоном нормального климата.
   * С saved: продолжение сохранённой партии.
   */
    constructor(
    input: HydrologyInput,
    climate: ClimateReader,
    ocean: OceanSink,
    saved?: HydrologyState,
    permeability?: number[],
  ) {
    this.cells = input.cells;
    this.terrain = input.terrain;
    this.climate = climate;
    this.ocean = ocean;
    this.n = input.cells.length;
    this.isLand = input.terrain.map((t) => t.landShare > 0);
    this.seaCells = Math.max(1, this.isLand.filter((l) => !l).length);
    this.evap = new Array<number>(this.n).fill(0);
    this.permeability = permeability ?? new Array<number>(this.n).fill(PERMEABILITY_DEFAULT);
    this.rebuildRouting();
    this.st = saved ? this.copyState(saved) : this.spinUp();
  }

  // ---------- чтение ----------

  /** Сглаженный сток ячейки, мм в месяц вместе с водой сверху. */
  flowOf(cellId: number): number {
    return this.st.flowAvg[cellId];
  }

  /** Есть ли в ячейке река. */
  isRiver(cellId: number): boolean {
    return this.st.river[cellId] === 1;
  }

  /** Сколько ячеек с рекой. */
  get riverCount(): number {
    return this.st.river.reduce((a, b) => a + b, 0);
  }

  snowOf(cellId: number): number {
    return this.st.snow[cellId];
  }

  iceOf(cellId: number): number {
    return this.st.ice[cellId];
  }

  lakeOf(cellId: number): number {
    return this.st.lake[cellId];
  }

  groundOf(cellId: number): number {
    return this.st.ground[cellId];
  }

  /** Куда ячейка отдаёт воду: номер соседа или -1 (впадина или море). */
  directionOf(cellId: number): number {
    return this.dir[cellId];
  }

  /** Общий запас льда на планете. */
  get totalIce(): number {
    let sum = 0;
    for (let i = 0; i < this.n; i++) sum += this.st.ice[i];
    return sum;
  }

  /** Ледники как группы соседних ячеек со льдом (п. 4). Порядок по наименьшему номеру ячейки. */
  glaciers(): Glacier[] {
    const seen = new Array<boolean>(this.n).fill(false);
    const out: Glacier[] = [];
    for (let start = 0; start < this.n; start++) {
      if (seen[start] || !(this.st.ice[start] > 0)) continue;
      const cells: number[] = [];
      const queue = [start];
      seen[start] = true;
      for (let head = 0; head < queue.length; head++) {
        const v = queue[head];
        cells.push(v);
        for (const w of this.cells[v].neighbors) {
          if (!seen[w] && this.st.ice[w] > 0) {
            seen[w] = true;
            queue.push(w);
          }
        }
      }
      cells.sort((a, b) => a - b);
      let stock = 0;
      let melt = 0;
      for (const c of cells) {
        stock += this.st.ice[c];
        melt += this.st.iceMelted[c];
      }
      out.push({ cells, stock, melt });
    }
    return out;
  }

  /** Копия состояния для сохранения. */
  getState(): HydrologyState {
    return this.copyState(this.st);
  }

  // ---------- часы ----------

  /** Подключается к часам: месяц и год. Остальные тики вода не читает. */
  onTick(tick: Tick): void {
    if (tick.kind === "month") this.stepMonth();
    else if (tick.kind === "year") this.stepYear();
  }

  /** Начался новый месяц: климат уже посчитал его погоду. */
  stepMonth(): void {
    this.stepMonthWith(this.climate.temperature, this.climate.humidity, this.climate.precipitation);
  }

  /**
   * Месяц воды по заданной погоде (температура °C, влажность 0-1, осадки мм в месяц).
   * Основной путь: stepMonth. Отдельно нужен для прогона начального состояния и для проверок.
   */
  stepMonthWith(temperature: number[], humidity: number[], precipitation: number[]): void {
    const st = this.st;
    const n = this.n;
    const local = new Array<number>(n).fill(0);

    for (let i = 0; i < n; i++) {
      if (!this.isLand[i]) continue;
      const t = temperature[i];
      const p = precipitation[i];
      let snow = st.snow[i] + (t < 0 ? p : 0);
      const rain = t < 0 ? 0 : p;
      const melt = t > 0 ? Math.min(snow, SNOW_MELT_K * t) : 0;
      snow -= melt;

      const pe = Math.min(EVAP_MAX, EVAP_K * Math.max(0, t) * Math.max(0, 1.2 - humidity[i]));
      this.evap[i] = pe;
      const wet = rain + melt;
      const net = wet - Math.min(pe, wet) + st.meltFlow[i];

      // Часть местного стока уходит под землю, подземные воды медленно отдают воду рекам.
      const infiltration = clamp(this.permeability[i], 0, 1) * net;
      let ground = st.ground[i] + infiltration;
      const base = GROUND_RATE * ground;
      ground -= base;
      let runoff = net - infiltration + base;

      // Озеро в ячейке, которая уже не впадина, постепенно стекает.
      if (this.dir[i] !== -1 && st.lake[i] > 0) {
        const drain = st.lake[i] * LAKE_DRAIN;
        st.lake[i] = q2(st.lake[i] - drain);
        runoff += drain;
      }

      st.snow[i] = q2(clamp(snow, 0, SNOW_MAX));
      st.snowMin[i] = Math.min(st.snowMin[i], st.snow[i]);
      st.ground[i] = q2(clamp(ground, 0, GROUND_MAX));
      if (st.ice[i] > 0) st.iceHeat[i] = q2(st.iceHeat[i] + Math.max(0, t));
      local[i] = runoff;
    }

    // Сток сверху вниз по цепочке. Во впадине вода копится озером.
    const inflow = new Array<number>(n).fill(0);
    const flow = new Array<number>(n).fill(0);
    for (const i of this.order) {
      const total = local[i] + inflow[i];
      flow[i] = total;
      const d = this.dir[i];
      if (d >= 0) {
        inflow[d] += total;
      } else {
        let lake = st.lake[i] + total;
        const evaporated = Math.min(lake, this.evap[i] * clamp(lake / LAKE_FULL, 0, 1));
        lake = Math.min(LAKE_MAX, lake - evaporated);
        st.lake[i] = q2(lake);
      }
    }

    // Реки: сглаженный сток и порог с запасом, чтобы русло не мигало между месяцами.
    for (let i = 0; i < n; i++) {
      if (!this.isLand[i]) continue;
      const avg = clamp(st.flowAvg[i] + FLOW_SMOOTH * (flow[i] - st.flowAvg[i]), 0, FLOW_MAX);
      st.flowAvg[i] = q2(avg);
      if (avg >= RIVER_ON) st.river[i] = 1;
      else if (avg < RIVER_OFF) st.river[i] = 0;
    }
  }

  /** Начался новый год: если изменился рельеф, пересчитывается стоки; затем лёд. */
  stepYear(): void {
    this.refreshRoutingIfTerrainChanged();
    const loss = this.stepIce();
    if (loss > 0) this.ocean.addMelt(loss / (this.seaCells * 1000));
  }

  /**
   * Загрузка игры: заменяет состояние на сохранённое (объект остаётся тем же, поэтому глобус его не теряет).
   * Без saved (старое сохранение): состояние строится заново прогоном нормального климата.
   * Вызывать после climate.restore и geology.restore.
   */
  restore(saved: HydrologyState | undefined): void {
    this.refreshRoutingIfTerrainChanged();    this.st = saved ? this.copyState(saved) : this.spinUp();
  }

  // ---------- внутреннее ----------

  /** Лёд за год. Возвращает чистую потерю запаса льда на планете (мм), 0 если запас вырос. */
  private stepIce(): number {
    const st = this.st;
    let before = 0;
    for (let i = 0; i < this.n; i++) before += st.ice[i];

    for (let i = 0; i < this.n; i++) {
      if (!this.isLand[i]) continue;
      // Толстый ледяной щит на слабое тепло отвечает медленно, тонкий лёд тает как раньше.
      const slow = st.ice[i] >= ICE_CAP / 2 ? Math.min(1, st.iceHeat[i] / 40) : 1;
      const melt = Math.min(st.ice[i], ICE_MELT_K * st.iceHeat[i] * slow);      st.ice[i] -= melt;
      st.iceMelted[i] = q2(melt);
      st.meltFlow[i] = q2(melt / MONTHS_PER_YEAR);
      // Снег, который не растаял за весь год, становится льдом.
      const kept = Math.min(st.snowMin[i], st.snow[i]);
      if (kept > 0) {
        st.ice[i] += kept;
        st.snow[i] = q2(st.snow[i] - kept);
      }
    }

    // Лишний лёд переливается вниз по склону: ледник вытягивается языком. В море он уходит
    // (откол айсбергов), во впадине тает в озеро.
    for (const i of this.order) {
      const excess = st.ice[i] - ICE_CAP;
      if (!(excess > 0)) continue;
      st.ice[i] = ICE_CAP;
      const d = this.dir[i];
      if (d === -1) st.lake[i] = q2(Math.min(LAKE_MAX, st.lake[i] + excess));
      else if (this.isLand[d]) st.ice[d] += excess;
    }

    let after = 0;
    for (let i = 0; i < this.n; i++) {
      st.ice[i] = q2(st.ice[i]);
      after += st.ice[i];
      st.iceHeat[i] = 0;
      st.snowMin[i] = st.snow[i];
    }
    return Math.max(0, before - after);
  }

  /** Направление стока и порядок расчёта по текущим высотам. */
  private rebuildRouting(): void {
    const n = this.n;
    const height = this.terrain.map((t) => t.height);
    const dir = new Array<number>(n).fill(-1);
    for (let i = 0; i < n; i++) {
      if (!this.isLand[i]) continue;
      let best = -1;
      let bestHeight = height[i];
      for (const w of this.cells[i].neighbors) {
        // Самый низкий сосед; при равенстве меньший номер (соседи идут по возрастанию номера).
        if (height[w] < bestHeight) {
          bestHeight = height[w];
          best = w;
        }
      }
      dir[i] = best;
    }
    const order: number[] = [];
    for (let i = 0; i < n; i++) if (this.isLand[i]) order.push(i);
    order.sort((a, b) => height[b] - height[a] || a - b);
    this.dir = dir;
    this.order = order;
    this.routedHeights = height;
  }

  /** Направление стока пересчитывается только когда рельеф изменился (оползень, канал, календарь). */
  private refreshRoutingIfTerrainChanged(): void {
    for (let i = 0; i < this.n; i++) {
      if (this.terrain[i].height !== this.routedHeights[i]) {
        this.rebuildRouting();
        return;
      }
    }
  }

  /** Начальное состояние: лёд там, где никогда не теплее нуля, затем прогон нормального климата. */
  private spinUp(): HydrologyState {
    const n = this.n;
    const norm = this.climate.getState();
    const zeros = (): number[] => new Array<number>(n).fill(0);
    const st: HydrologyState = {
      snow: zeros(),
      snowMin: zeros(),
      ice: zeros(),
      iceHeat: zeros(),
      iceMelted: zeros(),
      meltFlow: zeros(),
      lake: zeros(),
      ground: zeros(),
      flowAvg: zeros(),
      river: zeros(),
    };
    for (let i = 0; i < n; i++) {
      if (!this.isLand[i]) continue;
      let warmest = -Infinity;
      for (let m = 0; m < MONTHS_PER_YEAR; m++) warmest = Math.max(warmest, norm.normT[i * MONTHS_PER_YEAR + m]);
      if (warmest <= 0) st.ice[i] = q2(ICE_CAP * 1);
    }
    this.st = st;

    const t = new Array<number>(n);
    const h = new Array<number>(n);
    const p = new Array<number>(n);
    for (let year = 0; year < SPINUP_YEARS; year++) {
      // Порядок как в игре: месяцы 1..11, затем 0 (граница года), затем годовой шаг.
      for (let k = 1; k <= MONTHS_PER_YEAR; k++) {
        const m = k % MONTHS_PER_YEAR;
        for (let i = 0; i < n; i++) {
          t[i] = norm.normT[i * MONTHS_PER_YEAR + m];
          h[i] = norm.normH[i * MONTHS_PER_YEAR + m];
          p[i] = norm.normP[i * MONTHS_PER_YEAR + m];
        }
        this.stepMonthWith(t, h, p);
      }
      this.stepIce();
    }
    return this.st;
  }

  private copyState(s: HydrologyState): HydrologyState {
    return {
      snow: s.snow.slice(),
      snowMin: s.snowMin.slice(),
      ice: s.ice.slice(),
      iceHeat: s.iceHeat.slice(),
      iceMelted: s.iceMelted.slice(),
      meltFlow: s.meltFlow.slice(),
      lake: s.lake.slice(),
      ground: s.ground.slice(),
      flowAvg: s.flowAvg.slice(),
      river: s.river.slice(),
    };
  }
}

const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

function isNumArray(x: unknown, length: number, lo: number, hi: number): x is number[] {
  return Array.isArray(x) && x.length === length && x.every((v) => isNum(v) && v >= lo && v <= hi);
}

/** Проверка сохранённого состояния воды. Возвращает его или null, если оно повреждено. */
export function validateHydrologyState(raw: unknown, cellCount: number): HydrologyState | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!isNumArray(r.snow, cellCount, 0, SNOW_MAX)) return null;
  if (!isNumArray(r.snowMin, cellCount, 0, SNOW_MAX)) return null;
  if (!isNumArray(r.ice, cellCount, 0, ICE_CAP + 1)) return null;
  if (!isNumArray(r.iceHeat, cellCount, 0, 1e6)) return null;
  if (!isNumArray(r.iceMelted, cellCount, 0, ICE_CAP + 1)) return null;
  if (!isNumArray(r.meltFlow, cellCount, 0, ICE_CAP)) return null;
  if (!isNumArray(r.lake, cellCount, 0, LAKE_MAX)) return null;
  if (!isNumArray(r.ground, cellCount, 0, GROUND_MAX)) return null;
  if (!isNumArray(r.flowAvg, cellCount, 0, FLOW_MAX)) return null;
  if (!isNumArray(r.river, cellCount, 0, 1) || !(r.river as number[]).every((v) => v === 0 || v === 1)) return null;
  return {
    snow: r.snow,
    snowMin: r.snowMin as number[],
    ice: r.ice as number[],
    iceHeat: r.iceHeat as number[],
    iceMelted: r.iceMelted as number[],
    meltFlow: r.meltFlow as number[],
    lake: r.lake as number[],
    ground: r.ground as number[],
    flowAvg: r.flowAvg as number[],
    river: r.river as number[],
  };
}
