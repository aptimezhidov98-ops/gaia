// Игровое время и ритмы расчёта (архитектурный документ, п. 4).
// Время хранится целым числом игровых часов, поэтому счёт точный и повторяемый.
// Часы только отсчитывают время и выдают «тики»: реальных расчётов в них пока нет.

export type Speed = "pause" | "normal" | "slow" | "medium" | "fast";
export type Mode = "detailed" | "batch";
export type TickKind = "fast" | "month" | "year" | "multiyear";

export interface Tick {
  kind: TickKind;
  /** Игровое время тика в часах с начала партии. */
  hours: number;
}

// Календарь игры. Временные значения, уточняются на прототипе.
export const HOURS_PER_DAY = 24;
export const DAYS_PER_MONTH = 30;
export const MONTHS_PER_YEAR = 12;
export const HOURS_PER_MONTH = HOURS_PER_DAY * DAYS_PER_MONTH;
export const HOURS_PER_YEAR = HOURS_PER_MONTH * MONTHS_PER_YEAR;
/** «Раз в несколько лет»: смена типа почвы, перерасчёт групп ледников. */
export const YEARS_PER_MULTIYEAR = 5;
const HOURS_PER_MULTIYEAR = HOURS_PER_YEAR * YEARS_PER_MULTIYEAR;

/** Длина быстрого шага (погода, события): фиксирована и не меняется. */
export const FAST_STEP_HOURS = 1;

/** Игровых часов в секунду реального времени. Временные значения. */
export const SPEED_HOURS_PER_SECOND: Record<Speed, number> = {
  pause: 0,
  normal: 1,
  slow: 24,
  medium: HOURS_PER_MONTH,
  fast: HOURS_PER_YEAR,
};

/** Защита от «зависшего» кадра: за один вызов считаем не больше столько реальных секунд. */
export const MAX_FRAME_SECONDS = 0.25;

/** Режим выбирается только по скорости (архитектурный документ, п. 4). */
export function modeOf(speed: Speed): Mode {
  return speed === "medium" || speed === "fast" ? "batch" : "detailed";
}

export interface CalendarDate {
  /** Сколько полных лет прошло с начала партии. */
  year: number;
  /** 1-12 */
  month: number;
  /** 1-30 */
  day: number;
  /** 0-23 */
  hour: number;
}

export function calendarOf(hours: number): CalendarDate {
  return {
    year: Math.floor(hours / HOURS_PER_YEAR),
    month: Math.floor((hours % HOURS_PER_YEAR) / HOURS_PER_MONTH) + 1,
    day: Math.floor((hours % HOURS_PER_MONTH) / HOURS_PER_DAY) + 1,
    hour: hours % HOURS_PER_DAY,
  };
}

export interface ClockState {
  hours: number;
  speed: Speed;
}

export class GameClock {
  private hours = 0;
  private speed: Speed = "pause";
  /** Остаток времени меньше одного часа, переходит на следующий кадр. */
  private budget = 0;

  get elapsedHours(): number {
    return this.hours;
  }

  get currentSpeed(): Speed {
    return this.speed;
  }

  get mode(): Mode {
    return modeOf(this.speed);
  }

  get date(): CalendarDate {
    return calendarOf(this.hours);
  }

  setSpeed(speed: Speed): void {
    this.speed = speed;
  }

  /** Для сохранения. */
  getState(): ClockState {
    return { hours: this.hours, speed: this.speed };
  }

  /** Для загрузки. */
  setState(state: ClockState): void {
    this.hours = state.hours;
    this.speed = state.speed;
    this.budget = 0;
  }

  /** Прошло realSeconds реального времени: продвигает игровое время по текущей скорости. */
  advance(realSeconds: number): Tick[] {
    const dt = Math.min(Math.max(realSeconds, 0), MAX_FRAME_SECONDS);
    this.budget += dt * SPEED_HOURS_PER_SECOND[this.speed];
    const whole = Math.floor(this.budget);
    this.budget -= whole;
    return this.advanceHours(whole);
  }

  /**
   * Продвигает время на целое число игровых часов и возвращает тики по порядку.
   * Подробный режим: быстрый шаг каждый час. Пакетный: быстрых шагов нет,
   * время перескакивает от границы месяца к границе месяца.
   * На границе года порядок такой: месяц, год, несколько лет.
   */
  advanceHours(count: number): Tick[] {
    const ticks: Tick[] = [];
    let remaining = Math.floor(count);
    while (remaining > 0) {
      if (this.mode === "detailed") {
        this.hours += FAST_STEP_HOURS;
        remaining -= FAST_STEP_HOURS;
        ticks.push({ kind: "fast", hours: this.hours });
      } else {
        const toBoundary = HOURS_PER_MONTH - (this.hours % HOURS_PER_MONTH);
        const step = Math.min(remaining, toBoundary);
        this.hours += step;
        remaining -= step;
      }
      if (this.hours % HOURS_PER_MONTH === 0) {
        ticks.push({ kind: "month", hours: this.hours });
        if (this.hours % HOURS_PER_YEAR === 0) {
          ticks.push({ kind: "year", hours: this.hours });
          if (this.hours % HOURS_PER_MULTIYEAR === 0) {
            ticks.push({ kind: "multiyear", hours: this.hours });
          }
        }
      }
    }
    return ticks;
  }
}
