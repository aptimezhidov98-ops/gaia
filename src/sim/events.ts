// Беды (архитектурный документ, п. 8 и Приложение А; «Геология», п. 3, 5).
// Пока только подземные: извержение, землетрясение, оползень, лавина.
// Раз в месяц для каждого вида решается, случилось ли событие. Где: чаще там, где накопитель полнее.
// Случайность берётся из seed и номера месяца, поэтому загрузка продолжает мир так же.

import type { Cell } from "./grid.ts";
import type { Geology, ZoneKind } from "./geology.ts";

export type EventKind = "eruption" | "quake" | "landslide" | "avalanche";

export const EVENT_NAMES: Record<EventKind, string> = {
  eruption: "Извержение",
  quake: "Землетрясение",
  landslide: "Оползень",
  avalanche: "Лавина",
};

export interface GameEvent {
  /** Порядковый номер: по нему каждое событие обрабатывается только один раз. */
  id: number;
  kind: EventKind;
  cell: number;
  /** Общая шкала 1..10. */
  strength: number;
  year: number;
  month?: number;
}

export interface Trace {
  kind: EventKind;
  strength: number;
  year: number;
}

export interface EventsState {
  nextId: number;
  /** Сколько месяцев прошло. */
  month: number;
  /** До трёх последних следов на каждой ячейке. */
  traces: Trace[][];
  /** Последние события по всей планете, новые в конце. */
  recent: GameEvent[];
}

// ---------- временные значения (уточняются на прототипе) ----------

/** Сколько событий в год по всей планете. Остальные из «около 5» дадут вода, погода и пожары. */
const SOURCES: { zone: ZoneKind; perYear: number }[] = [
  { zone: "volcanic", perYear: 0.5 },
  { zone: "fault", perYear: 1 },
  { zone: "slope", perYear: 0.5 },
];
/** Ниже этого накопителя ячейка сама не срабатывает. */
const MIN_ACCUMULATOR = 0.25;
const MAX_TRACES = 3;
const MAX_RECENT = 30;

/** Число 0..1 из трёх целых, одинаковое на всех устройствах. */
function roll(a: number, b: number, c: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ b ^ (h >>> 13), 0xc2b2ae35);
  h = Math.imul(h ^ c ^ (h >>> 16), 0x27d4eb2f);
  h = Math.imul(h ^ (h >>> 15), 0x165667b1);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export class Events {
  private readonly cells: Cell[];
  private readonly geology: Geology;
  private readonly seed: number;
  private readonly hasSnow: (cell: number) => boolean;
  private st: EventsState;

  constructor(cells: Cell[], geology: Geology, seed: number, hasSnow: (cell: number) => boolean = () => false) {
    this.cells = cells;
    this.geology = geology;
    this.seed = seed;
    this.hasSnow = hasSnow;
    this.st = this.initialState();
  }

  tracesOf(cell: number): readonly Trace[] {
    return this.st.traces[cell];
  }

  get recent(): readonly GameEvent[] {
    return this.st.recent;
  }
  
    get month(): number {
    return this.st.month;
    }
  get year(): number {
    return Math.floor(this.st.month / 12);
  }
  
  /** Прошёл месяц. Возвращает новые события. */
  stepMonth(snow: (cell: number) => boolean = this.hasSnow): GameEvent[] {    this.st.month += 1;
    const year = Math.floor(this.st.month / 12);
    const happened: GameEvent[] = [];
    SOURCES.forEach((source, k) => {
      if (roll(this.seed, this.st.month, 3 * k) >= source.perYear / 12) return;
      const cell = this.pickCell(source.zone, roll(this.seed, this.st.month, 3 * k + 1));
      if (cell < 0) return;
      const full = this.geology.accumulatorOf(cell);
      const luck = roll(this.seed, this.st.month, 3 * k + 2) ** 8;
      const strength = Math.min(10, 1 + Math.floor(full * 5 + luck * 5));
      // Слабое событие снимает мало напряжения, сильное почти всё.
      this.geology.release(cell, (strength / 10) ** 2);
      const kind: EventKind =
        source.zone === "volcanic" ? "eruption"
        : source.zone === "fault" ? "quake"
        : snow(cell) ? "avalanche" : "landslide";      const event: GameEvent = { id: this.st.nextId++, kind, cell, strength, year, month: this.st.month };
      this.record(event);
      happened.push(event);
    });
    return happened;
  }

  getState(): EventsState {
    return structuredClone(this.st);
  }

  /** Без saved (старое сохранение): следов и событий нет. */
  restore(saved: EventsState | undefined): void {
    this.st = saved ? structuredClone(saved) : this.initialState();
  }

  private initialState(): EventsState {
    return { nextId: 1, month: 0, traces: this.cells.map(() => []), recent: [] };
  }

  /** Ячейка нужной зоны: чем полнее накопитель, тем вероятнее. -1: подходящих нет. */
  private pickCell(zone: ZoneKind, r: number): number {
    const weights = this.cells.map((c) => {
      const full = this.geology.accumulatorOf(c.id);
      return this.geology.zoneOf(c.id) === zone && full >= MIN_ACCUMULATOR ? full ** 3 : 0;
    });
    let left = r * weights.reduce((sum, w) => sum + w, 0);
    for (let i = 0; i < weights.length; i++) {
      left -= weights[i];
      if (weights[i] > 0 && left <= 0) return i;
    }
    return -1;
  }

  private record(event: GameEvent): void {
    const traces = this.st.traces[event.cell];
    traces.push({ kind: event.kind, strength: event.strength, year: event.year });
    if (traces.length > MAX_TRACES) traces.shift();
    this.st.recent.push(event);
    if (this.st.recent.length > MAX_RECENT) this.st.recent.shift();
  }
}
