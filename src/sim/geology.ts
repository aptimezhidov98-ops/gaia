// Геология (документ «Геология», п. 2-4, 6.1, 11).
//
// Устройство в двух словах.
// Физики плит и магмы нет. У ячейки есть:
//   - зона (вулканическая, разломная, склоновая) или никакой: задаётся один раз по карте;
//   - накопитель: одно число 0..1, которое раз в год растёт со скоростью своей зоны и не выше 1;
//   - запас недр: одно число, которое само не восстанавливается, его уменьшает только добыча.
// Кроме того, раз в год игра проверяет календарь медленных перемен: заранее заданный список
// записей «в таком-то году такая-то область поднялась». Календарь одинаков в каждой партии.
//
// Сами события (извержение, землетрясение, оползень) запускаются на этапе 7: они читают накопитель
// и сбрасывают его через release(). Игрок (этап 8) меняет скорость накопления и досрочно запускает
// событие через addAccumulation(). Пока этих источников нет, накопители просто растут.
//
// Случайности здесь нет: одна и та же карта даёт один и тот же результат.
// Все хранимые числа округляются, чтобы сохранение и загрузка не меняли ход мира.

import type { Cell } from "./grid.ts";
import type { Terrain } from "./terrain.ts";
import { HOURS_PER_YEAR, type Tick } from "./clock.ts";
import { Events, type EventsState } from "./events.ts";

export type ZoneKind = "volcanic" | "fault" | "slope";

export interface GeologyInput {
  cells: Cell[];
  /** Карта. Геология меняет в ней только высоту и тип поверхности (календарь медленных перемен). */
  terrain: Terrain[];
}

/** То, что нельзя восстановить само и поэтому сохраняется. */
export interface GeologyState {
  /** Накопитель каждой ячейки, 0..1. У ячеек без зоны всегда 0. */
  accumulator: number[];
  /** Запас недр каждой ячейки, 0..100. */
  reserve: number[];
  /** Сколько записей календаря медленных перемен уже применено (по порядку). */
  calendarApplied: number;
  events?: EventsState;
}

// ---------- временные значения (уточняются на прототипе) ----------

/** Прирост накопителя за год (доля от верхней границы). Вулканическая зона копит медленно, разломная быстрее. */
const VOLCANIC_RATE = 1 / 300;
const FAULT_RATE = 1 / 150;
/** Склоновая: базовая скорость, умножается на крутизну (от 0.5 до 2). */
const SLOPE_RATE = 1 / 60;
/** Перепад высот с соседом (метры), с которого ячейка считается склоновой зоной. */
const SLOPE_MIN_DROP_M = 1800;
/** Перепад, при котором склон считается обычно крутым (множитель 1), метры. */
const SLOPE_NORMAL_DROP_M = 3000;
/** Радиус точки зоны на карте, градусы дуги. Ближайшая ячейка к точке входит в зону всегда. */
const ZONE_RADIUS_DEG = 5;
/** Верхняя граница накопителя (архитектурный документ, п. 11). */
const ACCUMULATOR_MAX = 1;
/** Начальный накопитель каждой зоны лежит между этими долями (по месту, без случайности). */
const START_MIN = 0.1;
const START_MAX = 0.7;
/** Запас недр: от и до в начале партии. Горы богаче. */
const RESERVE_MIN = 25;
const RESERVE_MAX = 80;
const MOUNTAIN_RESERVE_FACTOR = 1.4;
const RESERVE_CAP = 100;
/** Высота, с которой поверхность считается горами (как в карте). */
const MOUNTAIN_HEIGHT = 2000;

const clamp = (x: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, x));
const round = (x: number, digits: number): number => {
  const f = 10 ** digits;
  return Math.round(x * f) / f;
};
const q2 = (x: number): number => round(x, 2);
const q4 = (x: number): number => round(x, 4);

// ---------- карта зон ----------

/**
 * Опорные точки зон [широта, долгота]. За основу взяты реальные границы плит и вулканические пояса;
 * игровые зоны добавляются в тот же список. Зона может быть и на суше, и на дне океана.
 */
const VOLCANIC_POINTS: [number, number][] = [
  [58, -155], [53, -168], [46, -122], [19, -99], [13, -87], [0, -78], [-16, -71], [-23, -68], [-38, -71],
  [55, 160], [36, 138], [14, 121], [-7, 110], [-2, 120], [-38, 176], [64, -20], [20, -155],
  [40, 15], [37, 25], [3, 36], [-4, 35], [15, -61],
];

const FAULT_POINTS: [number, number][] = [
  [35, -119], [40, 33], [30, 80], [27, 92], [35, 145], [-30, -74], [-3, 98], [31, 35], [-43, 170],
  [-12, -79], [0, -20], [40, -30], [60, -148], [28, 52],
];

const DEG = Math.PI / 180;

function toVec(lat: number, lon: number): [number, number, number] {
  const la = lat * DEG;
  const lo = lon * DEG;
  return [Math.cos(la) * Math.cos(lo), Math.sin(la), Math.cos(la) * Math.sin(lo)];
}

/** Угол между ячейкой и точкой, градусы дуги. */
function angleDeg(cell: Cell, v: [number, number, number]): number {
  const dot = cell.position[0] * v[0] + cell.position[1] * v[1] + cell.position[2] * v[2];
  return Math.acos(clamp(dot, -1, 1)) / DEG;
}

/** Ячейки точки: все ближе радиуса и, в любом случае, ближайшая (при равенстве меньший номер). */
function cellsAround(cells: Cell[], lat: number, lon: number, radiusDeg: number): number[] {
  const v = toVec(lat, lon);
  let best = 0;
  let bestAngle = Infinity;
  const near: number[] = [];
  for (const c of cells) {
    const a = angleDeg(c, v);
    if (a < bestAngle - 1e-9) {
      bestAngle = a;
      best = c.id;
    }
    if (a <= radiusDeg) near.push(c.id);
  }
  if (!near.includes(best)) near.push(best);
  return near;
}

/** Гладкое число от 0 до 1 по месту на шаре, без случайности (как неровность берегов на карте). */
function placeNoise(cell: Cell, a: number, b: number, c: number): number {
  const p = cell.position;
  const v = 0.5 + 0.5 * Math.sin(a * p[0] + 1.1) * Math.sin(b * p[1] + 0.4) * Math.sin(c * p[2] + 2.3);
  return q2(clamp(v, 0, 1));
}

// ---------- календарь медленных перемен (п. 6.1) ----------

/** Запись календаря. Пока одна разновидность: горный подъём (рельеф). */
export interface CalendarEntry {
  /** Год с начала партии, в который запись срабатывает. */
  year: number;
  lat: number;
  lon: number;
  /** Радиус области, градусы дуги. */
  radius: number;
  /** На сколько метров поднимается рельеф в центре области (к краю до нуля). */
  uplift: number;
}

/**
 * ВАЖНО: любое изменение этого списка (порядок, число записей, значения) требует поднять
 * SAVE_FORMAT_VERSION в save.ts: в сохранении хранится только число сработавших записей.
 *
 * Список записей по порядку лет. Одинаков в каждой партии. Записей немного: они игровые и показывают
 * заметные перемены, а не точный дрейф плит. Временный список для карты-заглушки.
 */
export const CALENDAR: CalendarEntry[] = [
  { year: 300, lat: 32, lon: 85, radius: 12, uplift: 150 },
  { year: 700, lat: -20, lon: -68, radius: 10, uplift: 120 },
  { year: 1200, lat: 45, lon: 15, radius: 8, uplift: 100 },
  { year: 2000, lat: 8, lon: 38, radius: 8, uplift: 100 },
];

export const CALENDAR_LENGTH = CALENDAR.length;

// ---------- геология ----------

const ZONE_NAMES: Record<ZoneKind, string> = {
  volcanic: "вулканическая",
  fault: "разломная",
  slope: "склоновая",
};

export function zoneName(kind: ZoneKind): string {
  return ZONE_NAMES[kind];
}

export class Geology {
  private readonly cells: Cell[];
  private readonly terrain: Terrain[];
  private readonly n: number;
  /** Высота, тип поверхности и доля суши в начале партии (до календаря, до уровня моря). */
  private readonly originalHeight: number[];
  private readonly originalSurface: Terrain["surface"][];
  private readonly originalLand: number[];
  /** Зона каждой ячейки (null: зоны нет). Не меняется во время игры. */
  private readonly zones: (ZoneKind | null)[];
  /** Прирост накопителя за год, по ячейкам. Для ячеек без зоны 0. */
  private readonly rates: number[];
  /** Для каждой записи календаря: ячейки области и вес (1 в центре, 0 на краю). Только суша. */
  private readonly calendarCells: [number, number][][];
  private st: GeologyState;
  readonly events: Events;

  /** Без saved: новый мир. С saved: продолжение сохранённой партии (рельеф календаря возвращается на место). */
  constructor(input: GeologyInput, saved?: GeologyState) {
    this.cells = input.cells;
    this.terrain = input.terrain;
    this.n = input.cells.length;
    this.originalHeight = input.terrain.map((t) => t.height);
    this.originalSurface = input.terrain.map((t) => t.surface);
    this.originalLand = input.terrain.map((t) => t.landShare);

    this.zones = new Array<ZoneKind | null>(this.n).fill(null);
    this.rates = new Array<number>(this.n).fill(0);
    this.buildZones();
    this.events = new Events(input.cells, this, 1);
    this.events.restore(saved?.events);

    this.calendarCells = CALENDAR.map((entry) => {
      const v = toVec(entry.lat, entry.lon);
      const list: [number, number][] = [];
      for (const c of this.cells) {
        if (!(this.originalLand[c.id] > 0)) continue;
        const d = angleDeg(c, v);
        if (d < entry.radius) list.push([c.id, 1 - d / entry.radius]);
      }
      return list;
    });

    this.st = saved ? this.copyState(saved) : this.initialState();
    this.normalizeState();
    this.applyCalendarUpTo(this.st.calendarApplied);
  }

  // ---------- чтение ----------

  /** Зона ячейки или null. */
  zoneOf(cellId: number): ZoneKind | null {
    return this.zones[cellId];
  }

  /** Накопитель ячейки, 0..1 (0, если зоны нет). */
  accumulatorOf(cellId: number): number {
    return this.st.accumulator[cellId];
  }

  /** Запас недр ячейки, 0..100. */
  reserveOf(cellId: number): number {
    return this.st.reserve[cellId];
  }

  /** Сколько записей календаря уже сработало. */
  get calendarApplied(): number {
    return this.st.calendarApplied;
  }

  /** Копия состояния для сохранения. */
  getState(): GeologyState {
    const events = this.events.getState();
    return { ...this.copyState(this.st), ...(events.month > 0 ? { events } : {}) };  }

  // ---------- воздействия (события, игрок, человечество) ----------

  /** Накопитель растёт или падает напрямую (рычаги игрока, толчки соседних событий). Выше границы и ниже нуля не выходит. */
  addAccumulation(cellId: number, delta: number): void {
    if (Number.isNaN(delta) || this.zones[cellId] === null) return;
    this.st.accumulator[cellId] = q4(clamp(this.st.accumulator[cellId] + delta, 0, ACCUMULATOR_MAX));
  }

  /** Событие произошло: накопитель сбрасывается. share = 1 полностью, меньше: частично (п. 3). */
  release(cellId: number, share = 1): void {
    if (Number.isNaN(share) || this.zones[cellId] === null) return;
    const left = 1 - clamp(share, 0, 1);
    this.st.accumulator[cellId] = q4(this.st.accumulator[cellId] * left);
  }

  /** Добыча человечества: берёт из запаса недр, сколько есть. Возвращает, сколько взято на самом деле. */
  mine(cellId: number, amount: number): number {
    if (Number.isNaN(amount)) return 0;
    const taken = Math.min(this.st.reserve[cellId], Math.max(0, amount));
    this.st.reserve[cellId] = q2(this.st.reserve[cellId] - taken);
    return taken;
  }

  // ---------- часы ----------

  /** Подключается к часам: геология читает только тик «год». */
  onTick(tick: Tick): void {
    if (tick.kind === "year") this.stepYear(Math.floor(tick.hours / HOURS_PER_YEAR));
  }

  /**
   * Начался новый год (year: сколько лет прошло с начала партии). Сначала срабатывают записи календаря,
   * потом накопители растут. На любом ускорении записи срабатывают по порядку.
   */
  stepYear(year: number): void {
    while (this.st.calendarApplied < CALENDAR_LENGTH && CALENDAR[this.st.calendarApplied].year <= year) {
      this.applyEntry(this.st.calendarApplied);
      this.st.calendarApplied += 1;
    }
    const acc = this.st.accumulator;
    for (let i = 0; i < this.n; i++) {
      if (this.zones[i] === null) continue;
      acc[i] = q4(Math.min(ACCUMULATOR_MAX, acc[i] + this.rates[i]));
    }
  }

  /**
   * Загрузка игры: заменяет состояние на сохранённое (объект остаётся тем же, поэтому глобус его не теряет).
   * Без saved (старое сохранение): геология как в начале партии, рельеф без перемен календаря.
   */
  restore(saved: GeologyState | undefined): void {
    this.resetTerrain();
    this.st = saved ? this.copyState(saved) : this.initialState();
    this.events.restore(saved?.events);
    this.normalizeState();
    this.applyCalendarUpTo(this.st.calendarApplied);
  }

  // ---------- внутреннее ----------

  private initialState(): GeologyState {
    const accumulator = new Array<number>(this.n).fill(0);
    const reserve = new Array<number>(this.n).fill(0);
    for (const c of this.cells) {
      const i = c.id;
      if (this.zones[i] !== null) {
        accumulator[i] = q4(START_MIN + (START_MAX - START_MIN) * placeNoise(c, 7.3, 5.1, 3.7));
      }
      if (this.originalLand[i] > 0) {
        let base = RESERVE_MIN + (RESERVE_MAX - RESERVE_MIN) * placeNoise(c, 3.1, 4.3, 2.7);
        if (this.originalSurface[i] === "mountains") base *= MOUNTAIN_RESERVE_FACTOR;
        reserve[i] = q2(Math.min(RESERVE_CAP, base * (0.5 + 0.5 * this.originalLand[i])));
      }
    }
    return { accumulator, reserve, calendarApplied: 0 };
  }

  /** Раскладывает зоны по карте: сначала вулканические, потом разломные, потом склоновые (по перепаду высот). */
  private buildZones(): void {
    const mark = (points: [number, number][], kind: ZoneKind, rate: number): void => {
      for (const [lat, lon] of points) {
        for (const id of cellsAround(this.cells, lat, lon, ZONE_RADIUS_DEG)) {
          if (this.zones[id] === null) {
            this.zones[id] = kind;
            this.rates[id] = rate;
          }
        }
      }
    };
    mark(VOLCANIC_POINTS, "volcanic", VOLCANIC_RATE);
    mark(FAULT_POINTS, "fault", FAULT_RATE);

    for (const c of this.cells) {
      if (this.zones[c.id] !== null) continue;
      let drop = 0;
      for (const w of c.neighbors) {
        drop = Math.max(drop, Math.abs(this.originalHeight[c.id] - this.originalHeight[w]));
      }
      if (drop >= SLOPE_MIN_DROP_M) {
        this.zones[c.id] = "slope";
        this.rates[c.id] = SLOPE_RATE * clamp(drop / SLOPE_NORMAL_DROP_M, 0.5, 2);
      }
    }
  }

  private surfaceFor(i: number, height: number): Terrain["surface"] {
    // Берётся доля суши из начала партии, а не текущая: океан к этому времени мог уже забрать берег,
    // и результат зависел бы от порядка загрузки. Так он всегда один и тот же.
    const land = this.originalLand[i];
    return land >= 0.5 ? (height >= MOUNTAIN_HEIGHT ? "mountains" : "plain") : "sea";
  }

  private applyEntry(index: number): void {
    const entry = CALENDAR[index];
    for (const [cell, weight] of this.calendarCells[index]) {
      const t = this.terrain[cell];
      t.height = Math.round(t.height + entry.uplift * weight);
      t.surface = this.surfaceFor(cell, t.height);
    }
  }

  /** Вернуть рельеф карты к началу партии. */
  private resetTerrain(): void {
    for (let i = 0; i < this.n; i++) {
      this.terrain[i].height = this.originalHeight[i];
      this.terrain[i].surface = this.originalSurface[i];
    }
  }

  /** Применить первые count записей календаря к рельефу (рельеф при этом уже в состоянии начала партии). */
  private applyCalendarUpTo(count: number): void {
    for (let k = 0; k < count; k++) this.applyEntry(k);
  }

  /** Убирает из загруженного состояния то, чего быть не может: накопитель вне зон и запас недр в море. */
  private normalizeState(): void {
    for (let i = 0; i < this.n; i++) {
      if (this.zones[i] === null) this.st.accumulator[i] = 0;
      if (!(this.originalLand[i] > 0)) this.st.reserve[i] = 0;
    }
  }

  private copyState(s: GeologyState): GeologyState {
    return { accumulator: s.accumulator.slice(), reserve: s.reserve.slice(), calendarApplied: s.calendarApplied };
  }
}

const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

function isNumArray(x: unknown, length: number, lo: number, hi: number): x is number[] {
  return Array.isArray(x) && x.length === length && x.every((v) => isNum(v) && v >= lo && v <= hi);
}

/** Проверка сохранённого состояния геологии. Возвращает его или null, если оно повреждено. */
export function validateGeologyState(raw: unknown, cellCount: number): GeologyState | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!isNumArray(r.accumulator, cellCount, 0, ACCUMULATOR_MAX)) return null;
  if (!isNumArray(r.reserve, cellCount, 0, RESERVE_CAP)) return null;
  if (!isNum(r.calendarApplied) || !Number.isInteger(r.calendarApplied)) return null;
  if (r.calendarApplied < 0 || r.calendarApplied > CALENDAR_LENGTH) return null;
  const events = r.events as EventsState | undefined;
  return { accumulator: r.accumulator, reserve: r.reserve, calendarApplied: r.calendarApplied, ...(events ? { events } : {}) };
}
