// Хранимая часть исследований («Человечество», п. 9). Этап 6, кусок 3.
// Без зависимостей: её читает threats.ts.

/** Технологии эпох 1 и 2, вместе с обеими ветками развилок. */
export const TECH_COUNT = 27;
/** Сколько технологий блок изучает сразу. */
export const SLOT_COUNT = 3;

export interface ResearchState {
  /** Накопленные очки: по TECH_COUNT чисел на блок. */
  points: number[];
  /** Освоено (1) или нет (0): по TECH_COUNT чисел на блок. */
  done: number[];
  /** Что изучают сейчас: по SLOT_COUNT номеров на блок, -1 если место свободно. */
  slots: number[];
  /** Защита, которую требует тяжёлая беда: по номеру на блок, -1 если нет. */
  alarm: number[];
  /** Обычное число людей в блоке (берётся в первый год); 0 до него. */
  ref: number;
  /** Дамбы и плотины (dams.ts): по четыре числа: ячейка, вид, уровень, состояние. Нет, пока ничего не построено. */
  dams?: number[];
  /** Отношения соседних блоков (relations.ts): по три числа: блок, блок, отношение от -1 до 1. */
  ties?: number[];
  /** Сколько лет подряд у блока нехватка еды или воды: по числу на блок. */
  trouble?: number[];
}

export function newResearch(blockCount: number): ResearchState {
  const fill = (n: number, v: number): number[] => new Array<number>(n).fill(v);
  return {
    points: fill(blockCount * TECH_COUNT, 0),
    done: fill(blockCount * TECH_COUNT, 0),
    slots: fill(blockCount * SLOT_COUNT, -1),
    alarm: fill(blockCount, -1),
    ref: 0,
  };
}

export function copyResearch(s: ResearchState): ResearchState {
  return {
    points: s.points.slice(), done: s.done.slice(), slots: s.slots.slice(), alarm: s.alarm.slice(), ref: s.ref,
    ...(s.dams ? { dams: s.dams.slice() } : {}),
    ...(s.ties ? { ties: s.ties.slice() } : {}),
    ...(s.trouble ? { trouble: s.trouble.slice() } : {}),
  };
}

function validDams(x: unknown): x is number[] {
  if (!Array.isArray(x) || x.length % 4 !== 0) return false;
  for (let k = 0; k < x.length; k += 4) {
    const [cell, kind, level, state] = x.slice(k, k + 4) as unknown[];
    if (typeof cell !== "number" || !Number.isInteger(cell) || cell < 0) return false;
    if (kind !== 0 && kind !== 1) return false;
    if (level !== 1 && level !== 2 && level !== 3) return false;
    if (typeof state !== "number" || !(state >= 0 && state <= 1)) return false;
  }
  return true;
}

function validTies(x: unknown, blockCount: number): x is number[] {
  if (!Array.isArray(x) || x.length % 3 !== 0) return false;
  return x.every((v: unknown, k) =>
    typeof v === "number" && (k % 3 === 2 ? v >= -1 && v <= 1 : Number.isInteger(v) && v >= 0 && v < blockCount));
}

export function validateResearch(raw: unknown, blockCount: number): ResearchState | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const ok = (x: unknown, length: number, lo: number, hi: number, whole: boolean): x is number[] =>
    Array.isArray(x) && x.length === length &&
    x.every((v) => typeof v === "number" && v >= lo && v <= hi && (!whole || Number.isInteger(v)));
  const size = blockCount * TECH_COUNT;
  if (!ok(r.points, size, 0, 1e9, false) || !ok(r.done, size, 0, 1, true)) return null;
  if (!ok(r.slots, blockCount * SLOT_COUNT, -1, TECH_COUNT - 1, true)) return null;
  if (!ok(r.alarm, blockCount, -1, TECH_COUNT - 1, true)) return null;
  if (typeof r.ref !== "number" || !(r.ref >= 0) || !Number.isFinite(r.ref)) return null;
  const dams = r.dams;
  if (dams !== undefined && !validDams(dams)) return null;
  const ties = r.ties;
  if (ties !== undefined && !validTies(ties, blockCount)) return null;
  const trouble = r.trouble;
  if (trouble !== undefined && !ok(trouble, blockCount, 0, 50, true)) return null;
  return copyResearch({
    points: r.points, done: r.done, slots: r.slots, alarm: r.alarm, ref: r.ref,
    ...(dams ? { dams } : {}),
    ...(ties ? { ties } : {}),
    ...(trouble ? { trouble } : {}),
  });
}
