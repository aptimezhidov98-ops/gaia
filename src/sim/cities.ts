// Города, этап 5, кусок 5 («Человечество», п. 4).
//
// Город это обжитая ячейка из короткого списка: не больше одного на ячейку и не больше 80 на планету.
// Порог задаётся один раз в начале партии так, чтобы городов было около 30, и дальше не меняется.
// Раз в год: где людей стало больше порога, появляется город; обезлюдевший (меньше 80% порога) исчезает.
// Мегаполис это город выше второго порога (в начале партии таких около пяти).
// Состояние (два порога и список ячеек) хранится вместе с людьми. Случайности нет. Числа временные.

import type { Humans } from "./humans.ts";

export interface CityState {
  /** Порог населения города. */
  threshold: number;
  /** Порог населения мегаполиса. */
  mega: number;
  /** Ячейки с городами, по возрастанию номера. */
  ids: number[];
}

export const START_CITIES = 30;
export const START_MEGA = 5;
export const CITY_LIMIT = 80;
/** Город держится, пока людей не меньше этой доли порога (чтобы не мигал). */
const KEEP = 0.8;
/** Меньше стольких людей городом не бывает. */
const MIN_THRESHOLD = 1000;

type People = Pick<Humans, "getState" | "restore">;

/** Номера ячеек, подходящих под ok, от самых людных к малолюдным. */
function crowded(population: readonly number[], ok: (cell: number) => boolean): number[] {
  return population
    .map((_, i) => i)
    .filter(ok)
    .sort((a, b) => population[b] - population[a] || a - b);
}

const ascending = (ids: number[]): number[] => ids.sort((a, b) => a - b);

/** Города начала партии: самые людные ячейки, пороги берутся из них. */
export function foundCities(population: readonly number[]): CityState {
  const ids = crowded(population, (i) => population[i] >= MIN_THRESHOLD).slice(0, START_CITIES);
  const nth = (n: number): number =>
    ids.length ? population[ids[Math.min(n, ids.length) - 1]] : MIN_THRESHOLD;
  const threshold = nth(START_CITIES);
  const mega = nth(START_MEGA);
  return { threshold, mega, ids: ascending(ids) };
}

/** Список городов на следующий год. */
export function nextCities(state: CityState, population: readonly number[]): CityState {
  const kept = state.ids.filter((i) => population[i] >= state.threshold * KEEP);
  const has = new Set(kept);
  const fresh = crowded(population, (i) => !has.has(i) && population[i] > state.threshold).slice(
    0,
    Math.max(0, CITY_LIMIT - kept.length),
  );
  return { threshold: state.threshold, mega: state.mega, ids: ascending([...kept, ...fresh]) };
}

/** Города партии; если их ещё не считали (новая партия или старое сохранение), считает. */
export function ensureCities(humans: People): CityState {
  const state = humans.getState();
  if (state.cities) return state.cities;
  state.cities = foundCities(state.population);
  humans.restore(state);
  return state.cities;
}

/** Раз в год, после движения людей. */
export function updateCities(tick: { kind: string }, humans: People): void {
  if (tick.kind !== "year") return;
  const cities = ensureCities(humans);
  const state = humans.getState();
  state.cities = nextCities(cities, state.population);
  humans.restore(state);
}

/** Пометка для сведений о ячейке. */
export function cityLabel(humans: People, cellId: number): string {
  const { cities, population } = humans.getState();
  if (!cities || !cities.ids.includes(cellId)) return "";
  return population[cellId] >= cities.mega ? " (мегаполис)" : " (город)";
}

export function copyCities(c: CityState): CityState {
  return { threshold: c.threshold, mega: c.mega, ids: c.ids.slice() };
}

/** Проверка сохранённого списка городов. Возвращает его или null, если он повреждён. */
export function validateCities(raw: unknown, cellCount: number): CityState | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const size = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
  if (!size(r.threshold) || !size(r.mega)) return null;
  const ids = r.ids;
  if (!Array.isArray(ids) || ids.length > CITY_LIMIT || new Set(ids).size !== ids.length) return null;
  if (!ids.every((i) => Number.isInteger(i) && i >= 0 && i < cellCount)) return null;
  return { threshold: r.threshold, mega: r.mega, ids: ids.slice() };
}
