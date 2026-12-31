// Климат и атмосфера (документ «Климат и атмосфера», п. 2-5, 8, 10).
//
// Устройство в двух словах.
// У каждой ячейки есть «норма» (климат): типичная температура и влажность
// для каждого из 12 месяцев. Реальное состояние месяца = норма + «отклонение».
// Отклонение каждый месяц делится с соседями (ветер сносит его по ветру),
// затухает и подпитывается воздействиями (парниковые газы, солнечная активность,
// течения, позже вулканы и рычаги игрока). Поэтому изменение в одной ячейке расходится
// по соседним, а без воздействий планета остаётся у своей нормы и не «ползёт».
// Раз в год норма медленно сдвигается к тому, что было на самом деле (климат
// как среднее за годы). Та часть воздействия, которая уже вошла в норму, второй раз
// не подпитывает отклонение: постоянный толчок сдвигает климат на свою величину и не
// копится дальше, а после снятия толчка климат возвращается.
//
// Случайности здесь нет: одно и то же начало даёт один и тот же результат.
// Все хранимые числа округляются, чтобы сохранение и загрузка
// не меняли ход мира ни на единицу.

import type { Cell } from "./grid.ts";
import type { Terrain } from "./terrain.ts";
import { HOURS_PER_MONTH, HOURS_PER_YEAR, MONTHS_PER_YEAR, type Tick } from "./clock.ts";

export interface ClimateInput {
  cells: Cell[];
  terrain: Terrain[];
}

/** То, что нельзя восстановить само и поэтому сохраняется. */
export interface ClimateState {
  /** Парниковые газы: 0 = исходный уровень. Растут от выбросов, медленно падают. */
  greenhouse: number;
  /** Уровень парниковых газов, уже «заложенный» в климат (отстаёт от текущего). */
  greenhouseNorm: number;
  /** Солнечная активность: 0 = исходный уровень. */
  solar: number;
  solarNorm: number;
  /** Отклонение температуры (°C) и влажности от нормы, по ячейкам. */
  anomalyT: number[];
  anomalyH: number[];
  /** Климат: норма по ячейкам и месяцам, индекс ячейка * 12 + месяц. */
  normT: number[];
  normH: number[];
  normP: number[];
  /** Что было в каждом месяце текущего года (из этого раз в год пересчитывается норма). */
  recT: number[];
  recH: number[];
  recP: number[];
  /** Часть местных воздействий, уже «заложенная» в климат, по ячейкам. */
  localNormT: number[];
  localNormH: number[];
  /** Сумма местных воздействий за месяцы текущего года, по ячейкам. */
  localSumT: number[];
  localSumH: number[];
}

// ---------- Временные значения, уточняются на прототипе ----------

/** Градусов на единицу парниковых газов и солнечной активности. */
export const GREENHOUSE_TEMP_PER_UNIT = 2;
export const SOLAR_TEMP_PER_UNIT = 1;
export const GREENHOUSE_RANGE: [number, number] = [-3, 10];
export const SOLAR_RANGE: [number, number] = [-3, 3];
/** Доля парниковых газов, которая уходит сама за год. */
const GREENHOUSE_DECAY_PER_YEAR = 0.01;
/** Как быстро норма сдвигается к фактическому за год (0.1 = память около десяти лет). */
const CLIMATE_INERTIA = 0.1;

/** Доля отклонения, которая остаётся к следующему месяцу. */
const DECAY_T = 0.75;
const DECAY_H = 0.6;
/** Обмен с соседями: поровну со всеми (D) и по ветру (ADV).
 *  Условие устойчивости: D + ADV * 2 <= 1 (ветер не быстрее WIND_MAX). */
const MIX_T = 0.35;
const WIND_ADV_T = 0.3;
const MIX_H = 0.15;
const WIND_ADV_H = 0.4;

const WIND_MAX = 15;
const WIND_GRADIENT = 0.12;
const CONTINENT_CELLS = 4;

const CLOUDINESS_DEFAULT = 0.5;
const PRESSURE_DEFAULT = 1013;

const T_MIN = -90;
const T_MAX = 60;
const ANOMALY_T_LIMIT = 40;

const q = (x: number): number => {
  const r = Math.round(x * 1000000) / 1000000;
  return r === 0 ? 0 : r;
};
const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
const q4 = (x: number): number => Math.round(x * 1000000) / 1000000;
const q2 = (x: number): number => Math.round(x * 100) / 100 || 0;
/** Номер месяца (0-11) по игровому времени. */
export function monthOfHours(hours: number): number {
  return Math.floor((hours % HOURS_PER_YEAR) / HOURS_PER_MONTH);
}

/** -1 середина зимы севера ... +1 середина лета севера (юг наоборот). */
function seasonPhase(month: number): number {
  return -Math.cos((2 * Math.PI * (month + 0.5)) / MONTHS_PER_YEAR);
}

interface Geometry {
  n: number;
  sinLat: number[];
  latDeg: number[];
  /** Единичные направления на каждого соседа в местной системе «восток, север». */
  dirE: number[][];
  dirN: number[][];
  /** Высота суши в метрах (море = 0). */
  height: number[];
  landShare: number[];
  /** 0 у моря ... 1 в глубине материка. */
  inland: number[];
}

function buildGeometry(input: ClimateInput): Geometry {
  const { cells, terrain } = input;
  const n = cells.length;
  const sinLat: number[] = [];
  const latDeg: number[] = [];
  const dirE: number[][] = [];
  const dirN: number[][] = [];
  const height: number[] = [];
  const landShare: number[] = [];

  for (let i = 0; i < n; i++) {
    const p = cells[i].position;
    sinLat.push(p[1]);
    latDeg.push((Math.asin(clamp(p[1], -1, 1)) * 180) / Math.PI);
    height.push(terrain[i].landShare > 0 ? Math.max(0, terrain[i].height) : 0);
    landShare.push(terrain[i].landShare);

    // Восток = p x (0,1,0), север = вверх без составляющей вдоль p.
    let e: [number, number, number] = [-p[2], 0, p[0]];
    let el = Math.hypot(e[0], e[1], e[2]);
    if (el < 1e-9) {
      e = [1, 0, 0];
      el = 1;
    }
    e = [e[0] / el, e[1] / el, e[2] / el];
    let nv: [number, number, number] = [-p[1] * p[0], 1 - p[1] * p[1], -p[1] * p[2]];
    let nl = Math.hypot(nv[0], nv[1], nv[2]);
    if (nl < 1e-9) {
      nv = [0, 0, 1];
      nl = 1;
    }
    nv = [nv[0] / nl, nv[1] / nl, nv[2] / nl];

    const de: number[] = [];
    const dn: number[] = [];
    for (const j of cells[i].neighbors) {
      const r = cells[j].position;
      const dot = p[0] * r[0] + p[1] * r[1] + p[2] * r[2];
      const d: [number, number, number] = [r[0] - dot * p[0], r[1] - dot * p[1], r[2] - dot * p[2]];
      const dl = Math.hypot(d[0], d[1], d[2]) || 1;
      de.push((d[0] * e[0] + d[1] * e[1] + d[2] * e[2]) / dl);
      dn.push((d[0] * nv[0] + d[1] * nv[1] + d[2] * nv[2]) / dl);
    }
    dirE.push(de);
    dirN.push(dn);
  }

  // Расстояние от моря в ячейках (ячейка с долей суши меньше половины считается морем).
  const dist = new Array<number>(n).fill(-1);
  const queue: number[] = [];
  for (let i = 0; i < n; i++) {
    if (terrain[i].landShare < 0.5) {
      dist[i] = 0;
      queue.push(i);
    }
  }
  for (let head = 0; head < queue.length; head++) {
    const v = queue[head];
    for (const w of cells[v].neighbors) {
      if (dist[w] === -1) {
        dist[w] = dist[v] + 1;
        queue.push(w);
      }
    }
  }
  const inland = dist.map((d) => (d < 0 ? 1 : clamp(d / CONTINENT_CELLS, 0, 1)));

  return { n, sinLat, latDeg, dirE, dirN, height, landShare, inland };
}

/** Температура по грубой норме зоны: экватор жаркий, полюса холодные, зима и лето, высота. */
function zoneTemperature(g: Geometry, i: number, month: number): number {
  const s = g.sinLat[i];
  let t = 27 - 44 * s * s;
  t += 20 * s * (0.6 + 0.6 * g.inland[i]) * seasonPhase(month);
  t -= (6.5 * g.height[i]) / 1000;
  return t;
}

/** Влажность 0-1 по грубой норме зоны: влажный экватор, сухие пустыни, влажные умеренные. */
function zoneHumidity(g: Geometry, i: number, month: number): number {
  const shifted = Math.abs(g.latDeg[i] - 8 * seasonPhase(month));
  const bump = (x: number, c: number, w: number): number => Math.exp(-(((x - c) / w) ** 2));
  let h =
    0.5 +
    0.35 * bump(shifted, 0, 12) -
    0.3 * bump(shifted, 28, 9) +
    0.12 * bump(shifted, 55, 12) -
    0.12 * bump(shifted, 85, 10);
  h += 0.2 * (1 - g.landShare[i]) - 0.15 * g.inland[i] * g.landShare[i];
  return clamp(h, 0.05, 0.98);
}

function precipitationFrom(h: number, t: number, oro: number): number {
  const x = clamp((h - 0.25) / 0.7, 0, 1);
  const cold = 0.4 + 0.6 * clamp((t + 20) / 40, 0, 1);
  return (4 + 250 * x ** 1.3) * cold * oro;
}

interface Wind {
  east: number[];
  north: number[];
}

export class Climate {
  private readonly g: Geometry;
  private readonly cells: Cell[];
  private st: ClimateState;
  private currentMonth: number;

  /** Текущее месячное состояние (для расчёта и для показа на глобусе). Не сохраняется: считается заново. */
  temperature: number[] = [];
  humidity: number[] = [];
  precipitation: number[] = [];
  windEast: number[] = [];
  windNorth: number[] = [];
  /** Облачность и давление пока постоянны и в расчёте не участвуют (роль решается на этапе данных). */
  cloudiness: number[] = [];
  pressure: number[] = [];

  /**
   * Местные воздействия (°C и доля влажности, держатся, пока заданы). Заполняют океан,
   * позже вулканы и рычаги игрока. Сами значения в сохранение не входят.
   */
  localForcingT: number[];
  localForcingH: number[];

  /**
   * Без saved: новый мир, климат по грубым зонам, отклонения нулевые.
   * С saved: продолжение сохранённой партии. hours: игровое время (чтобы знать месяц).
   */
  constructor(input: ClimateInput, saved?: ClimateState, hours = 0) {
    this.g = buildGeometry(input);
    this.cells = input.cells;
    this.currentMonth = monthOfHours(hours);
    this.localForcingT = new Array(this.g.n).fill(0);
    this.localForcingH = new Array(this.g.n).fill(0);
    this.st = saved ? this.copyState(saved) : this.initialState();
    this.deriveCurrent();
  }

  get month(): number {
    return this.currentMonth;
  }

  get cellCount(): number {
    return this.g.n;
  }

  /** Копия состояния для сохранения. */
  getState(): ClimateState {
    return this.copyState(this.st);
  }

  /**
   * Загрузка игры: заменяет состояние на сохранённое (объект остаётся тем же, поэтому глобус его не теряет).
   * Без saved (старое сохранение): климат по грубым зонам, месяц по игровому времени.
   */
  restore(saved: ClimateState | undefined, hours: number): void {
    this.currentMonth = monthOfHours(hours);
    this.st = saved ? this.copyState(saved) : this.initialState();
    this.localForcingT.fill(0);
    this.localForcingH.fill(0);
    this.deriveCurrent();
  }

  /** Меняет парниковые газы (выбросы человечества, пожары, вулканы, рычаг игрока). */
  addGreenhouse(amount: number): void {
    this.st.greenhouse = q4(clamp(this.st.greenhouse + amount, GREENHOUSE_RANGE[0], GREENHOUSE_RANGE[1]));
  }

  setSolar(value: number): void {
    this.st.solar = q(clamp(value, SOLAR_RANGE[0], SOLAR_RANGE[1]));
  }

  get greenhouse(): number {
    return this.st.greenhouse;
  }

  get solar(): number {
    return this.st.solar;
  }

  /** Подключается к часам: месяц и год. Остальные тики климат не читает. */
  onTick(tick: Tick): void {
    if (tick.kind === "month") this.stepMonth(monthOfHours(tick.hours));
    else if (tick.kind === "year") this.stepYear();
  }

  /** Начался новый месяц с номером month (0-11). */
  stepMonth(month: number): void {
    const n = this.g.n;
    const prev = this.currentMonth;
    // Итог закончившегося месяца идёт в «память года».
    for (let i = 0; i < n; i++) {
      this.st.recT[i * MONTHS_PER_YEAR + prev] = q(this.temperature[i]);
      this.st.recH[i * MONTHS_PER_YEAR + prev] = q(this.humidity[i]);
      this.st.recP[i * MONTHS_PER_YEAR + prev] = q(this.precipitation[i]);
    }
    this.currentMonth = month;

    // Ветер нового месяца по норме месяца и прошлым отклонениям.
    const tmp = new Array<number>(n);
    for (let i = 0; i < n; i++) tmp[i] = this.st.normT[i * MONTHS_PER_YEAR + month] + this.st.anomalyT[i];
    const wind = this.computeWind(tmp);

    const globalT =
      GREENHOUSE_TEMP_PER_UNIT * (this.st.greenhouse - this.st.greenhouseNorm) +
      SOLAR_TEMP_PER_UNIT * (this.st.solar - this.st.solarNorm);

    // Отклонение подпитывает только та часть местного воздействия, которой в норме ещё нет.
    const forceT = new Array<number>(n);
    const forceH = new Array<number>(n);
    for (let i = 0; i < n; i++) {
      forceT[i] = this.localForcingT[i] - this.st.localNormT[i];
      forceH[i] = this.localForcingH[i] - this.st.localNormH[i];
      this.st.localSumT[i] = q(this.st.localSumT[i] + this.localForcingT[i]);
      this.st.localSumH[i] = q(this.st.localSumH[i] + this.localForcingH[i]);
    }

    const nextT = this.mix(this.st.anomalyT, wind, MIX_T, WIND_ADV_T, DECAY_T, globalT, forceT);
    const nextH = this.mix(this.st.anomalyH, wind, MIX_H, WIND_ADV_H, DECAY_H, 0, forceH);
    for (let i = 0; i < n; i++) {
      this.st.anomalyT[i] = q(clamp(nextT[i], -ANOMALY_T_LIMIT, ANOMALY_T_LIMIT));
      this.st.anomalyH[i] = q(clamp(nextH[i], -1, 1));
    }
    this.deriveCurrent();
  }

  /** Начался новый год: климат сдвигается к тому, что было, парниковые газы чуть убывают. */
  stepYear(): void {
    const n = this.g.n;
    const m = this.currentMonth;
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < MONTHS_PER_YEAR; k++) {
        const idx = i * MONTHS_PER_YEAR + k;
        const oldT = this.st.normT[idx];
        const oldH = this.st.normH[idx];
        this.st.normT[idx] = q(clamp(oldT + (this.st.recT[idx] - oldT) * CLIMATE_INERTIA, T_MIN, T_MAX));
        this.st.normH[idx] = q(clamp(oldH + (this.st.recH[idx] - oldH) * CLIMATE_INERTIA, 0.02, 1));
        this.st.normP[idx] = q(Math.max(0, this.st.normP[idx] + (this.st.recP[idx] - this.st.normP[idx]) * CLIMATE_INERTIA));
        if (k === m) {
          // Чтобы текущая температура не прыгала на границе года.
          this.st.anomalyT[i] = q(this.st.anomalyT[i] - (this.st.normT[idx] - oldT));
          this.st.anomalyH[i] = q(this.st.anomalyH[i] - (this.st.normH[idx] - oldH));
        }
      }
      // Местные воздействия входят в норму с той же скоростью, что и сама норма.
      const meanT = this.st.localSumT[i] / MONTHS_PER_YEAR;
      const meanH = this.st.localSumH[i] / MONTHS_PER_YEAR;
      this.st.localNormT[i] = q(this.st.localNormT[i] + (meanT - this.st.localNormT[i]) * CLIMATE_INERTIA);
      this.st.localNormH[i] = q(this.st.localNormH[i] + (meanH - this.st.localNormH[i]) * CLIMATE_INERTIA);
      this.st.localSumT[i] = 0;
      this.st.localSumH[i] = 0;
    }
    this.st.greenhouseNorm = q4(
      this.st.greenhouseNorm + (this.st.greenhouse - this.st.greenhouseNorm) * CLIMATE_INERTIA,
    );
    this.st.solarNorm = q(this.st.solarNorm + (this.st.solar - this.st.solarNorm) * CLIMATE_INERTIA);
    this.st.greenhouse = q4(
      clamp(this.st.greenhouse * (1 - GREENHOUSE_DECAY_PER_YEAR), GREENHOUSE_RANGE[0], GREENHOUSE_RANGE[1]),
    );
    this.deriveCurrent();
  }

  // ---------- внутреннее ----------

  private copyState(s: ClimateState): ClimateState {
    return {
      greenhouse: s.greenhouse,
      greenhouseNorm: s.greenhouseNorm,
      solar: s.solar,
      solarNorm: s.solarNorm,
      anomalyT: [...s.anomalyT],
      anomalyH: [...s.anomalyH],
      normT: [...s.normT],
      normH: [...s.normH],
      normP: [...s.normP],
      recT: [...s.recT],
      recH: [...s.recH],
      recP: [...s.recP],
      localNormT: [...s.localNormT],
      localNormH: [...s.localNormH],
      localSumT: [...s.localSumT],
      localSumH: [...s.localSumH],
    };
  }

  private initialState(): ClimateState {
    const n = this.g.n;
    const size = n * MONTHS_PER_YEAR;
    const normT = new Array<number>(size);
    const normH = new Array<number>(size);
    const normP = new Array<number>(size).fill(0);
    for (let i = 0; i < n; i++) {
      for (let m = 0; m < MONTHS_PER_YEAR; m++) {
        normT[i * MONTHS_PER_YEAR + m] = q2(clamp(zoneTemperature(this.g, i, m), T_MIN, T_MAX));
        normH[i * MONTHS_PER_YEAR + m] = q2(zoneHumidity(this.g, i, m));
      }
    }
    // Нормальные осадки: по норме влажности и рельефу (горы задерживают влагу).
    for (let m = 0; m < MONTHS_PER_YEAR; m++) {
      const t = new Array<number>(n);
      const h = new Array<number>(n);
      for (let i = 0; i < n; i++) {
        t[i] = normT[i * MONTHS_PER_YEAR + m];
        h[i] = normH[i * MONTHS_PER_YEAR + m];
      }
      const wind = this.computeWind(t);
      const oro = this.orographicFactor(wind);
      for (let i = 0; i < n; i++) normP[i * MONTHS_PER_YEAR + m] = q2(precipitationFrom(h[i], t[i], oro[i]));
    }
    return {
      greenhouse: 0,
      greenhouseNorm: 0,
      solar: 0,
      solarNorm: 0,
      anomalyT: new Array<number>(n).fill(0),
      anomalyH: new Array<number>(n).fill(0),
      normT,
      normH,
      normP,
      recT: [...normT],
      recH: [...normH],
      recP: [...normP],
      localNormT: new Array<number>(n).fill(0),
      localNormH: new Array<number>(n).fill(0),
      localSumT: new Array<number>(n).fill(0),
      localSumH: new Array<number>(n).fill(0),
    };
  }

  /** Считает температуру, влажность, ветер и осадки текущего месяца из нормы и отклонений. */
  private deriveCurrent(): void {
    const n = this.g.n;
    const m = this.currentMonth;
    const t = new Array<number>(n);
    const h = new Array<number>(n);
    for (let i = 0; i < n; i++) {
      t[i] = q(clamp(this.st.normT[i * MONTHS_PER_YEAR + m] + this.st.anomalyT[i], T_MIN, T_MAX));
      h[i] = q(clamp(this.st.normH[i * MONTHS_PER_YEAR + m] + this.st.anomalyH[i], 0.02, 1));
    }
    const wind = this.computeWind(t);
    const oro = this.orographicFactor(wind);
    this.temperature = t;
    this.humidity = h;
    this.windEast = wind.east.map(q);
    this.windNorth = wind.north.map(q);
    this.precipitation = t.map((tv, i) => q2(precipitationFrom(h[i], tv, oro[i])));
    this.cloudiness = new Array<number>(n).fill(CLOUDINESS_DEFAULT);
    this.pressure = new Array<number>(n).fill(PRESSURE_DEFAULT);
  }

  /** Ветер: пассаты, западные и полярные ветры, поправка на разницу нагрева соседей и на горы. */
  private computeWind(t: number[]): Wind {
    const n = this.g.n;
    const east = new Array<number>(n);
    const north = new Array<number>(n);
    for (let i = 0; i < n; i++) {
      const phi = (this.g.latDeg[i] * Math.PI) / 180;
      let u = -6 * Math.cos(4 * phi);
      let v = -2 * Math.sin(4 * phi);
      const nb = this.cells[i].neighbors;
      for (let k = 0; k < nb.length; k++) {
        const dT = t[nb[k]] - t[i];
        u += WIND_GRADIENT * dT * this.g.dirE[i][k];
        v += WIND_GRADIENT * dT * this.g.dirN[i][k];
      }
      const damp = 1 / (1 + this.g.height[i] / 3000);
      u *= damp;
      v *= damp;
      const speed = Math.hypot(u, v);
      if (speed > WIND_MAX) {
        u = (u / speed) * WIND_MAX;
        v = (v / speed) * WIND_MAX;
      }
      east[i] = u;
      north[i] = v;
    }
    return { east, north };
  }

  /** Горы задерживают влагу: перед хребтом осадков больше, за ним меньше. */
  private orographicFactor(wind: Wind): number[] {
    const n = this.g.n;
    const out = new Array<number>(n).fill(1);
    for (let i = 0; i < n; i++) {
      const nb = this.cells[i].neighbors;
      let sumW = 0;
      let sumH = 0;
      for (let k = 0; k < nb.length; k++) {
        const w = Math.max(0, -(wind.east[i] * this.g.dirE[i][k] + wind.north[i] * this.g.dirN[i][k])) / WIND_MAX;
        sumW += w;
        sumH += w * this.g.height[nb[k]];
      }
      if (sumW < 0.05) continue;
      const rise = (this.g.height[i] - sumH / sumW) / 1000;
      const factor = rise > 0 ? Math.min(2, 1 + 0.5 * rise) : Math.max(0.45, 1 + 0.35 * rise);
      out[i] = 1 + (factor - 1) * Math.min(1, sumW);
    }
    return out;
  }

  /** Обмен отклонением с соседями (поровну и по ветру), затухание и подпитка воздействиями. */
  private mix(
    a: number[],
    wind: Wind,
    mixShare: number,
    advShare: number,
    decay: number,
    globalForce: number,
    localForce: number[],
  ): number[] {
    const n = this.g.n;
    const out = new Array<number>(n);
    for (let i = 0; i < n; i++) {
      const nb = this.cells[i].neighbors;
      let sum = 0;
      let adv = 0;
      for (let k = 0; k < nb.length; k++) {
        const j = nb[k];
        sum += a[j];
        const w =
          Math.max(0, -(wind.east[i] * this.g.dirE[i][k] + wind.north[i] * this.g.dirN[i][k])) / WIND_MAX;
        adv += w * (a[j] - a[i]);
      }
      const mean = sum / nb.length;
      const mixed = a[i] + mixShare * (mean - a[i]) + advShare * adv;
      out[i] = decay * mixed + (1 - decay) * (globalForce + localForce[i]);
    }
    return out;
  }
}

const isNumArray = (x: unknown, length: number): x is number[] =>
  Array.isArray(x) && x.length === length && x.every((v) => typeof v === "number" && Number.isFinite(v));

/** Проверяет состояние климата из сохранения. Возвращает копию или null, если оно повреждено. */
export function validateClimateState(raw: unknown, cellCount: number): ClimateState | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const size = cellCount * MONTHS_PER_YEAR;
  for (const key of ["greenhouse", "greenhouseNorm", "solar", "solarNorm"] as const) {
    if (typeof r[key] !== "number" || !Number.isFinite(r[key] as number)) return null;
  }
  if (!isNumArray(r.anomalyT, cellCount) || !isNumArray(r.anomalyH, cellCount)) return null;
  for (const key of ["normT", "normH", "normP", "recT", "recH", "recP"] as const) {
    if (!isNumArray(r[key], size)) return null;
  }
  // Этих чисел нет в сохранениях до версии 20: тогда они нулевые.
  for (const key of ["localNormT", "localNormH", "localSumT", "localSumH"] as const) {
    if (r[key] !== undefined && !isNumArray(r[key], cellCount)) return null;
  }
  const local = (x: unknown): number[] => (x === undefined ? new Array<number>(cellCount).fill(0) : [...(x as number[])]);
  return {
    greenhouse: r.greenhouse as number,
    greenhouseNorm: r.greenhouseNorm as number,
    solar: r.solar as number,
    solarNorm: r.solarNorm as number,
    anomalyT: [...(r.anomalyT as number[])],
    anomalyH: [...(r.anomalyH as number[])],
    normT: [...(r.normT as number[])],
    normH: [...(r.normH as number[])],
    normP: [...(r.normP as number[])],
    recT: [...(r.recT as number[])],
    recH: [...(r.recH as number[])],
    recP: [...(r.recP as number[])],
    localNormT: local(r.localNormT),
    localNormH: local(r.localNormH),
    localSumT: local(r.localSumT),
    localSumH: local(r.localSumH),
  };
}
