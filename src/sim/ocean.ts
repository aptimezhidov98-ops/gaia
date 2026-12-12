// Океан (документ «Океан», п. 2-5, 10).
//
// Устройство в двух словах.
// Океан это несколько чисел, а не физика воды:
//   - у каждой морской и береговой ячейки одно число: температура поверхности воды;
//   - у каждого из 12 крупных течений одно число: сила (0-100%), маршрут задан заранее;
//   - у планеты два числа: тепло глубин и уровень моря.
//
// Что и когда считается (п. 10):
//   - каждый месяц: температура воды (подтягивается к температуре воздуха с запаздыванием);
//   - раз в год: сила течений, тепло глубин, уровень моря, потеря и возврат суши.
//
// Как океан влияет на климат: через воздействие на отклонение температуры
// (climate.localForcingT, градусы за месяц). Это три вещи:
//   1. берег и море: отклонение воздуха от нормы подтягивается к отклонению воды от её нормы.
//      Вода реагирует с запаздыванием, поэтому у моря жара и холод держатся дольше и мягче.
//      Само сезонное смягчение берега уже есть в начальном климате (удалённость от моря),
//      его океан второй раз не добавляет: иначе климат уползал бы всё дальше с каждым годом;
//   2. течения: вдоль маршрута и в соседних ячейках. Важно: всё считается ОТ НОРМЫ силы.
//      Нормальное течение уже «вшито» в начальный климат по зонам, поэтому при норме
//      воздействия нет. Ослабевшее течение перестаёт греть (или остужать) соседей, и климат
//      этих ячеек сдвигается (п. 3); усиленное делает наоборот;
//   3. глубина: часть тепла уходит в глубину и тормозит потепление, климат отвечает с
//      запаздыванием (п. 4).
//
// Случайности здесь нет: одно и то же начало даёт один и тот же результат.
// Все хранимые числа округляются, чтобы сохранение и загрузка не меняли ход мира.

import type { Cell } from "./grid.ts";
import type { Terrain } from "./terrain.ts";
import { MONTHS_PER_YEAR, type Tick } from "./clock.ts";
import type { Climate } from "./climate.ts";

export interface OceanInput {
  cells: Cell[];
  /** Ячейки карты. Океан меняет в них только долю суши (потеря и возврат суши, п. 5). */
  terrain: Terrain[];
}

/** То, что нельзя восстановить само и поэтому сохраняется. */
export interface OceanState {
  /** Температура поверхности воды, °C. Для ячеек без воды не используется (0). */
  seaT: number[];
  /** Сила каждого течения, 0-100%. */
  strength: number[];
  /** Сколько метров уровня моря добавила растаявшая суша (лёд), накоплено. */
  meltLevel: number;
  /** Растаявший за текущий год лёд в метрах уровня моря, ещё не учтённый годовым шагом. */
  meltPending: number;
  /** Тепло глубин: на сколько градусов прогрелась глубина (отстаёт от поверхности). */
  deepHeat: number;
  /** На сколько градусов вода на поверхности теплее исходной нормы (среднее за прошлый год). */
  surfaceAnomaly: number;
  /** Средняя исходная температура воды на планете (точка отсчёта для потепления). */
  baseMean: number;
  /** Накопление за год для среднего (сумма и число месяцев). */
  yearSum: number;
  yearCount: number;
  /** Текущая доля суши каждой ячейки (береговые меняются при росте и падении моря). */
  landShare: number[];
}

// ---------- временные значения (уточняются на прототипе) ----------

/** Насколько температура воды подтягивается к воздуху за месяц. */
const SST_INERTIA = 0.35;
/** Насколько воздух над морем и берегом подтягивается к воде (градусов воздействия на градус разницы). */
const COAST_K = 0.08;
/** Теплее или холоднее воды вдоль течения при отклонении силы на 100%, °C. */
const WATER_BIAS_DEG = 6;
/** Воздействие течения на воздух вдоль маршрута и рядом при отклонении силы на 100%, °C за месяц. */
const CURRENT_AIR_K = 3;
/** Выравнивание воды и воздуха вдоль маршрута (доля разницы со средним по маршруту). */
const EVEN_WATER = 0.3;
const EVEN_AIR = 0.1;
/** Торможение потепления глубиной: градусов воздействия на градус отставания глубины. */
const DEEP_DAMP = 0.1;
/** Доля суши, которая «не чувствует» глубину океана (внутри материка торможение слабее). */
const DEEP_LAND_FACTOR = 0.7;
/** Верхний предел воздействия океана на воздух ячейки, °C за месяц. */
const FORCING_MAX = 6;
/** Как быстро глубина догоняет поверхность (доля разницы за год). */
const DEEP_RATE = 0.04;
/** Тепловое расширение: метров уровня моря на градус тепла глубин. */
const EXPANSION_M_PER_DEG = 0.5;
/** Как сильно тает лёд ослабляет течение: доля ослабления на метр растаявшего за год (для самых северных и южных). */
const MELT_WEAKEN_PER_M = 40;
/** Как сильно потепление ослабляет течение: доля ослабления на градус выше порога. */
const WARM_WEAKEN_PER_DEG = 0.1;
const WARM_THRESHOLD = 1.5;
/** Как быстро сила течения идёт к своей цели (доля разницы за год). */
const STRENGTH_RATE = 0.15;
/** Потеря суши: доля суши низкого берега, которая уходит под воду при полном подъёме. */
const FLOOD_MAX = 0.8;
/** Подъём, при котором низкий берег теряет FLOOD_MAX, метры. */
const FLOOD_FULL_M = 4;
/** Выше этой высоты берег считается безопасным, метры. */
const SAFE_HEIGHT_M = 300;
/** Не больше этой доли суши за год (несколько процентов за шаг). */
const LAND_STEP_PER_YEAR = 0.03;
/** Ниже этой температуры вода замёрзла: игроку показывается она. */
const FREEZING_C = -1.8;

const clamp = (x: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, x));
const round = (x: number, digits: number): number => {
  const f = 10 ** digits;
  return Math.round(x * f) / f;
};
const q2 = (x: number): number => round(x, 2);
const q4 = (x: number): number => round(x, 4);

// ---------- течения ----------

interface CurrentDef {
  name: string;
  /** Тёплое греет соседей, холодное остужает. */
  warm: boolean;
  /** Нормальная сила, %. Это и стартовая сила. */
  norm: number;
  /** Опорные точки маршрута [широта, долгота]. */
  way: [number, number][];
}

/** 12 крупных течений. Маршруты между опорными точками прокладываются по морским ячейкам. */
const CURRENT_DEFS: CurrentDef[] = [
  { name: "Гольфстрим", warm: true, norm: 80, way: [[27, -79], [37, -65], [48, -40], [57, -15]] },
  { name: "Куросио", warm: true, norm: 75, way: [[20, 125], [32, 138], [40, 155], [44, 175]] },
  { name: "Северо-Тихоокеанское", warm: true, norm: 60, way: [[44, 175], [47, -165], [50, -150]] },
  { name: "Бразильское", warm: true, norm: 60, way: [[-8, -33], [-24, -44], [-38, -52]] },
  { name: "Агульясское", warm: true, norm: 65, way: [[-18, 42], [-30, 35], [-38, 22]] },
  { name: "Восточно-Австралийское", warm: true, norm: 60, way: [[-18, 152], [-30, 154], [-40, 150]] },
  { name: "Перуанское", warm: false, norm: 60, way: [[-42, -80], [-25, -88], [-6, -90]] },
  { name: "Калифорнийское", warm: false, norm: 55, way: [[50, -150], [36, -135], [22, -123]] },
  { name: "Бенгельское", warm: false, norm: 60, way: [[-36, 10], [-22, 3], [-6, -5]] },
  { name: "Западно-Австралийское", warm: false, norm: 55, way: [[-38, 100], [-27, 98], [-15, 103]] },
  { name: "Лабрадорское", warm: false, norm: 65, way: [[66, -62], [54, -52], [43, -52]] },
  {
    name: "Антарктическое",
    warm: false,
    norm: 70,
    way: [[-55, 0], [-55, 90], [-55, 180], [-55, -90], [-55, -10]],
  },
];

export const CURRENT_COUNT = CURRENT_DEFS.length;

/** Течение с готовым маршрутом. Маршрут во время игры не меняется (п. 3). */
export interface Current {
  id: number;
  name: string;
  warm: boolean;
  /** Нормальная сила, %. */
  norm: number;
  /** Цепочка соседних морских ячеек. */
  path: number[];
  /** Чувствительность к таянию льда: у полярных течений ближе к 1, у тропических ближе к 0. */
  sensitivity: number;
}

const DEG = Math.PI / 180;

function toVec(lat: number, lon: number): [number, number, number] {
  const la = lat * DEG;
  const lo = lon * DEG;
  return [Math.cos(la) * Math.cos(lo), Math.sin(la), Math.cos(la) * Math.sin(lo)];
}

/** Ближайшая морская ячейка к точке (при равенстве меньший номер). */
function nearestSea(cells: Cell[], isSea: boolean[], lat: number, lon: number): number {
  const v = toVec(lat, lon);
  let best = -1;
  let bestDot = -Infinity;
  for (const c of cells) {
    if (!isSea[c.id]) continue;
    const dot = c.position[0] * v[0] + c.position[1] * v[1] + c.position[2] * v[2];
    if (dot > bestDot + 1e-12) {
      bestDot = dot;
      best = c.id;
    }
  }
  return best;
}

/** Кратчайшая цепочка соседних морских ячеек от a до b. Без случайности. */
function seaPath(cells: Cell[], isSea: boolean[], a: number, b: number): number[] {
  if (a === b) return [a];
  const prev = new Array<number>(cells.length).fill(-2);
  prev[a] = -1;
  const queue = [a];
  for (let head = 0; head < queue.length && prev[b] === -2; head++) {
    for (const w of cells[queue[head]].neighbors) {
      if (isSea[w] && prev[w] === -2) {
        prev[w] = queue[head];
        queue.push(w);
      }
    }
  }
  if (prev[b] === -2) return [a, b];
  const path: number[] = [];
  for (let v = b; v !== -1; v = prev[v]) path.push(v);
  return path.reverse();
}

function buildCurrents(cells: Cell[], isSea: boolean[]): Current[] {
  return CURRENT_DEFS.map((def, id) => {
    const points = def.way.map(([lat, lon]) => nearestSea(cells, isSea, lat, lon));
    const path: number[] = [];
    for (let i = 0; i + 1 < points.length; i++) {
      for (const cell of seaPath(cells, isSea, points[i], points[i + 1])) {
        if (path[path.length - 1] !== cell) path.push(cell);
      }
    }
    let lat = 0;
    for (const c of path) lat += Math.abs(Math.asin(cells[c].position[1]) / DEG);
    const sensitivity = clamp(lat / path.length / 60, 0, 1);
    return { id, name: def.name, warm: def.warm, norm: def.norm, path, sensitivity };
  });
}

// ---------- океан ----------

export class Ocean {
  private readonly cells: Cell[];
  private readonly terrain: Terrain[];
  private readonly climate: Climate;
  private readonly n: number;
  /** Доля суши в начале партии (по ней считаются потери и возврат суши). */
  private readonly original: number[];
  /** Ячейки, где есть вода (доля суши меньше 1 в начале партии). */
  private readonly wet: boolean[];
  /** Вес ячейки в среднем по океану: доля воды. */
  private readonly waterWeight: number[];
  private readonly weightSum: number;
  private st: OceanState;
  /** Норма температуры воздуха по месяцам (копия из климата, обновляется раз в год): ячейка * 12 + месяц. */
  private normT: number[] = [];
  /** Какой была бы вода при нормальном климате и нормальных течениях: от неё считается отклонение воды. */
  private seaRef: number[] = [];

  readonly currents: Current[];
  /** Ячейки вокруг маршрута течения и их вес (маршрут 1, соседи 0.5). */
  private readonly influence: [number, number][][];

  /** Воздействие океана на воздух каждой ячейки, °C за месяц. Уже записано в климат. */
  forcingT: number[];

  /**
   * Без saved: новый мир, вода нормальная для времени года, течения в норме.
   * С saved: продолжение сохранённой партии.
   */
  constructor(input: OceanInput, climate: Climate, saved?: OceanState) {
    this.cells = input.cells;
    this.terrain = input.terrain;
    this.climate = climate;
    this.n = input.cells.length;
    this.original = input.terrain.map((t) => t.landShare);
    this.wet = this.original.map((s) => s < 1);
    this.waterWeight = this.original.map((s) => 1 - s);
    this.weightSum = this.waterWeight.reduce((a, b) => a + b, 0);

    const isSea = this.original.map((s) => s === 0);
    this.currents = buildCurrents(this.cells, isSea);
    this.influence = this.currents.map((c) => {
      const onPath = new Set(c.path);
      const list: [number, number][] = c.path.map((cell) => [cell, 1]);
      const near = new Set<number>();
      for (const cell of c.path) {
        for (const w of this.cells[cell].neighbors) if (!onPath.has(w)) near.add(w);
      }
      for (const w of [...near].sort((a, b) => a - b)) list.push([w, 0.5]);
      return list;
    });

    this.forcingT = new Array(this.n).fill(0);
    this.refreshReference();
    this.st = saved ? this.copyState(saved) : this.initialState();
    this.applyLandShare();
    // Новый океан климат не трогает до первого месяца (в новом мире воздействие и так нулевое).
    // Сохранённый океан возвращает климату своё воздействие, чтобы партия шла так же, как без сохранения.
    this.refreshForcing(saved !== undefined);
  }

  // ---------- чтение ----------

  /** Уровень моря относительно начала партии, метры. */
  get seaLevel(): number {
    return round(EXPANSION_M_PER_DEG * this.st.deepHeat + this.st.meltLevel, 3);
  }

  get deepHeat(): number {
    return this.st.deepHeat;
  }

  get surfaceAnomaly(): number {
    return this.st.surfaceAnomaly;
  }

  /** Сила течения, %. */
  strengthOf(currentId: number): number {
    return this.st.strength[currentId];
  }

  /** Есть ли в ячейке вода (в начале партии). */
  hasWater(cellId: number): boolean {
    return this.wet[cellId];
  }

  /** Температура воды для показа игроку; null, если в ячейке нет воды. Замёрзшая вода показывается как -1.8. */
  waterTemperature(cellId: number): number | null {
    if (!this.wet[cellId]) return null;
    return Math.max(this.st.seaT[cellId], FREEZING_C);
  }

  /** Копия состояния для сохранения. */
  getState(): OceanState {
    return this.copyState(this.st);
  }

  // ---------- воздействия (игрок, другие системы) ----------

  /** Сила течения меняется напрямую (рычаг игрока). Дальше она сама медленно идёт к норме. */
  addStrength(currentId: number, delta: number): void {
    this.st.strength[currentId] = q2(clamp(this.st.strength[currentId] + delta, 0, 100));
    this.refreshForcing();
  }

  /** Лёд растаял и ушёл в океан: метры уровня моря. Учитывается на годовом шаге. */
  addMelt(meters: number): void {
    this.st.meltPending = q4(Math.max(0, this.st.meltPending + meters));
  }

  // ---------- часы ----------

  /** Подключается к часам: месяц и год. Остальные тики океан не читает. */
  onTick(tick: Tick): void {
    if (tick.kind === "month") this.stepMonth();
    else if (tick.kind === "year") this.stepYear();
  }

  /** Начался новый месяц: вода подтягивается к воздуху (климат уже посчитал этот месяц). */
  stepMonth(): void {
    const air = this.climate.temperature;
    const bias = new Array<number>(this.n).fill(0);
    this.currents.forEach((c, k) => {
      const dev = this.deviation(k);
      if (dev === 0) return;
      const sign = c.warm ? 1 : -1;
      for (const [cell, w] of this.influence[k]) {
        if (this.wet[cell]) bias[cell] += sign * dev * WATER_BIAS_DEG * w;
      }
    });
    const seaT = this.st.seaT;
    for (let i = 0; i < this.n; i++) {
      if (!this.wet[i]) continue;
      const target = air[i] + clamp(bias[i], -10, 10);
      seaT[i] = q2(seaT[i] + SST_INERTIA * (target - seaT[i]));
    }
    // Сильное течение выравнивает воду вдоль маршрута, ослабевшее перестаёт (относительно нормы).
    this.currents.forEach((c, k) => {
      const dev = this.deviation(k);
      if (dev === 0) return;
      let mean = 0;
      for (const cell of c.path) mean += seaT[cell];
      mean /= c.path.length;
      for (const cell of c.path) seaT[cell] = q2(seaT[cell] + EVEN_WATER * dev * (mean - seaT[cell]));
    });

    this.st.yearSum = q4(this.st.yearSum + this.planetMeanWater());
    this.st.yearCount += 1;
    this.refreshForcing();
  }

  /** Начался новый год: течения, тепло глубин, уровень моря, суша берегов. */
  stepYear(): void {
    this.refreshReference();
    const s = this.st;
    if (s.yearCount > 0) {
      s.surfaceAnomaly = q2(s.yearSum / s.yearCount - s.baseMean);
    }
    s.yearSum = 0;
    s.yearCount = 0;

    s.deepHeat = q4(s.deepHeat + DEEP_RATE * (s.surfaceAnomaly - s.deepHeat));

    const melt = s.meltPending;
    s.meltLevel = q4(s.meltLevel + melt);
    s.meltPending = 0;

    // Течения медленно идут к цели: пресная вода от таяния и сильное потепление ослабляют, норма возвращает.
    const warmWeaken = WARM_WEAKEN_PER_DEG * Math.max(0, s.surfaceAnomaly - WARM_THRESHOLD);
    this.currents.forEach((c, k) => {
      const weaken = clamp(MELT_WEAKEN_PER_M * melt * c.sensitivity + warmWeaken, 0, 1);
      const target = c.norm * (1 - weaken);
      s.strength[k] = q2(clamp(s.strength[k] + STRENGTH_RATE * (target - s.strength[k]), 0, 100));
    });

    this.updateLandShare();
    this.refreshForcing();
  }

  /**
   * Загрузка игры: заменяет состояние на сохранённое (объект остаётся тем же, поэтому глобус его не теряет).
   * Без saved (старое сохранение): вода нормальная для времени года, течения в норме, суша как в начале партии.
   * Вызывать после climate.restore.
   */
  restore(saved: OceanState | undefined): void {
    this.refreshReference();
    this.st = saved ? this.copyState(saved) : this.initialState();
    this.applyLandShare();
    this.refreshForcing();
  }

  // ---------- внутреннее ----------

  /** Отклонение силы течения от нормы, доля (-1 ... 1). */
  private deviation(k: number): number {
    return (this.st.strength[k] - this.currents[k].norm) / 100;
  }

  private planetMeanWater(): number {
    let sum = 0;
    for (let i = 0; i < this.n; i++) if (this.wet[i]) sum += this.waterWeight[i] * this.st.seaT[i];
    return sum / this.weightSum;
  }

  private initialState(): OceanState {
    // Вода в начале партии такая, какой она бывает при нормальном климате (с запаздыванием за воздухом).
    const month = this.climate.month;
    return {
      seaT: this.wet.map((w, i) => (w ? q2(this.seaRef[i * MONTHS_PER_YEAR + month]) : 0)),
      strength: this.currents.map((c) => c.norm),
      meltLevel: 0,
      meltPending: 0,
      deepHeat: 0,
      surfaceAnomaly: 0,
      baseMean: this.initialBaseMean(),
      yearSum: 0,
      yearCount: 0,
      landShare: this.original.slice(),
    };
  }

  /** Средняя за год температура воды по норме климата: от неё отсчитывается потепление. */
  private initialBaseMean(): number {
    const norm = this.normT;
    let sum = 0;
    for (let i = 0; i < this.n; i++) {
      if (!this.wet[i]) continue;
      let year = 0;
      for (let m = 0; m < MONTHS_PER_YEAR; m++) year += norm[i * MONTHS_PER_YEAR + m];
      sum += (this.waterWeight[i] * year) / MONTHS_PER_YEAR;
    }
    return q2(sum / this.weightSum);
  }

  /**
   * Запоминает нормы климата и считает «нормальную» воду: как вода следовала бы за нормальным
   * воздухом год за годом (то же запаздывание, что и в stepMonth). Вызывается после шага климата.
   */
  private refreshReference(): void {
    this.normT = this.climate.getState().normT;
    const ref = new Array<number>(this.n * MONTHS_PER_YEAR).fill(0);
    for (let i = 0; i < this.n; i++) {
      if (!this.wet[i]) continue;
      const base = i * MONTHS_PER_YEAR;
      let s = this.normT[base];
      for (let pass = 0; pass < 6; pass++) {
        for (let m = 0; m < MONTHS_PER_YEAR; m++) {
          s += SST_INERTIA * (this.normT[base + m] - s);
          ref[base + m] = s;
        }
      }
    }
    this.seaRef = ref;
  }

  private applyLandShare(): void {
    for (let i = 0; i < this.n; i++) this.terrain[i].landShare = this.st.landShare[i];
  }

  /** Рост моря забирает сушу низкого берега, падение возвращает (п. 5). Горный берег не меняется. */
  private updateLandShare(): void {
    const level = Math.max(0, this.seaLevel);
    const rise = clamp(level / FLOOD_FULL_M, 0, 1);
    for (let i = 0; i < this.n; i++) {
      const orig = this.original[i];
      if (!(orig > 0 && orig < 1)) continue;
      const exposure = clamp(1 - this.terrain[i].height / SAFE_HEIGHT_M, 0, 1);
      const target = orig * (1 - FLOOD_MAX * rise * exposure);
      const cur = this.st.landShare[i];
      const next = q4(clamp(cur + clamp(target - cur, -LAND_STEP_PER_YEAR, LAND_STEP_PER_YEAR), 0, 1));
      this.st.landShare[i] = next;
      this.terrain[i].landShare = next;
    }
  }

  /** Считает воздействие океана на воздух и (если apply) записывает его в климат. */
  private refreshForcing(apply = true): void {
    const air = this.climate.temperature;
    const seaT = this.st.seaT;
    const f = new Array<number>(this.n).fill(0);

    // Берег и море: отклонение воздуха подтягивается к отклонению воды (вода отстаёт, поэтому смягчает).
    const month = this.climate.month;
    for (let i = 0; i < this.n; i++) {
      if (!this.wet[i]) continue;
      const k = i * MONTHS_PER_YEAR + month;
      f[i] += COAST_K * (seaT[i] - this.seaRef[k] - (air[i] - this.normT[k]));
    }

    // Течения (от нормы силы).
    this.currents.forEach((c, k) => {
      const dev = this.deviation(k);
      if (dev === 0) return;
      const sign = c.warm ? 1 : -1;
      for (const [cell, w] of this.influence[k]) f[cell] += sign * dev * CURRENT_AIR_K * w;
      let mean = 0;
      for (const cell of c.path) mean += air[cell];
      mean /= c.path.length;
      for (const cell of c.path) f[cell] += EVEN_AIR * dev * (mean - air[cell]);
    });

    // Глубина тормозит потепление, пока не прогреется сама.
    const gap = this.st.surfaceAnomaly - this.st.deepHeat;
    for (let i = 0; i < this.n; i++) {
      f[i] -= DEEP_DAMP * gap * (1 - DEEP_LAND_FACTOR * this.st.landShare[i]);
    }

    for (let i = 0; i < this.n; i++) {
      this.forcingT[i] = q2(clamp(f[i], -FORCING_MAX, FORCING_MAX));
      if (apply) this.climate.localForcingT[i] = this.forcingT[i];
    }
  }

  private copyState(s: OceanState): OceanState {
    return {
      ...s,
      seaT: s.seaT.slice(),
      strength: s.strength.slice(),
      landShare: s.landShare.slice(),
    };
  }
}

const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

function isNumArray(x: unknown, length: number, lo: number, hi: number): x is number[] {
  return Array.isArray(x) && x.length === length && x.every((v) => isNum(v) && v >= lo && v <= hi);
}

/** Проверка сохранённого состояния океана. Возвращает его или null, если оно повреждено. */
export function validateOceanState(raw: unknown, cellCount: number): OceanState | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!isNumArray(r.seaT, cellCount, -200, 200)) return null;
  if (!isNumArray(r.strength, CURRENT_COUNT, 0, 100)) return null;
  if (!isNumArray(r.landShare, cellCount, 0, 1)) return null;
  const nums = ["meltLevel", "meltPending", "deepHeat", "surfaceAnomaly", "baseMean", "yearSum"] as const;
  for (const key of nums) if (!isNum(r[key])) return null;
  if (!isNum(r.yearCount) || !Number.isInteger(r.yearCount) || r.yearCount < 0) return null;
  if ((r.meltPending as number) < 0) return null;
  return {
    seaT: r.seaT,
    strength: r.strength,
    landShare: r.landShare,
    meltLevel: r.meltLevel as number,
    meltPending: r.meltPending as number,
    deepHeat: r.deepHeat as number,
    surfaceAnomaly: r.surfaceAnomaly as number,
    baseMean: r.baseMean as number,
    yearSum: r.yearSum as number,
    yearCount: r.yearCount,
  };
}
