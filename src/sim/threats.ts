// Знание блоков об угрозах («Человечество», п. 7). Этап 6, кусок 1.
// На каждый блок и тип угрозы шкала 0-1; 1 значит, что причина понята.
// Шкала растёт от пережитых бед. После последней беды блок долго помнит всё, потом понемногу забывает.

import type { Tick } from "./clock.ts";

/** Все типы каталога катастроф, затем медленные изменения. Новые добавляются только в конец своей группы с обновлением чтения сохранений. */
export const THREAT_NAMES = [
  "извержение", "землетрясение", "оползень и лавина", "лахар", "цунами",
  "прорыв ледниковых озёр", "прорыв плотины", "ураган", "смерч", "дерехо",
  "песчаная буря", "ледяная буря", "кислотный дождь", "волна жары", "волна холода",
  "засуха", "наводнение", "штормовой нагон", "пожар", "падение метеорита",
  "геомагнитная буря",
  "падение плодородия", "загрязнение", "нехватка воды", "рост моря", "потепление",
  "вредители",
] as const;
export const THREAT_COUNT = THREAT_NAMES.length;
/** С этого номера идут медленные изменения. */
export const SLOW_FIRST = 21;

// ---------- временные значения (уточняются на прототипе) ----------
export const EVENTS_TO_KNOW = 10;
export const SLOW_YEARS_TO_KNOW = 20;
/** Столько тихих лет после беды помнят всё. */
export const MEMORY_YEARS = 20;
/** К этому году тишины от знания остаётся BASE_SHARE. */
export const FORGET_YEARS = 50;
/** Доля от наибольшего знания, ниже которой блок не забывает. */
export const BASE_SHARE = 1 / 3;
/** Сила по шкале 1-10: до WEAK_MAX слабая, от STRONG_MIN сильная. */
export const WEAK_MAX = 3;
export const STRONG_MIN = 7;

export interface ThreatState {
  /** Знание: по THREAT_COUNT чисел на блок, подряд по блокам. */
  known: number[];
  /** Наибольшее достигнутое знание. */
  peak: number[];
  /** Сколько лет прошло без такой беды. */
  quiet: number[];
}

const q4 = (x: number): number => Math.round(x * 10000) / 10000;

export function newThreats(blockCount: number): ThreatState {
  const zero = (): number[] => new Array<number>(blockCount * THREAT_COUNT).fill(0);
  return { known: zero(), peak: zero(), quiet: zero() };
}

export function copyThreats(s: ThreatState): ThreatState {
  return { known: s.known.slice(), peak: s.peak.slice(), quiet: s.quiet.slice() };
}

export function knowledgeOf(s: ThreatState, block: number, threat: number): number {
  return s.known[block * THREAT_COUNT + threat];
}

export function strengthWeight(strength: number): number {
  if (strength >= STRONG_MIN) return 2;
  return strength <= WEAK_MAX ? 0.5 : 1;
}

function grow(s: ThreatState, i: number, gain: number): void {
  s.known[i] = q4(Math.min(1, s.known[i] + gain));
  s.peak[i] = Math.max(s.peak[i], s.known[i]);
  s.quiet[i] = 0;
}

/** Блок пережил событие. На этапе 7 вызывается событиями, пока вручную из проверок. */
export function noteEvent(s: ThreatState, block: number, threat: number, strength: number): void {
  if (threat >= SLOW_FIRST) return;
  grow(s, block * THREAT_COUNT + threat, strengthWeight(strength) / EVENTS_TO_KNOW);
}

/** Год заметного медленного изменения. */
export function noteSlowYear(s: ThreatState, block: number, threat: number): void {
  if (threat < SLOW_FIRST) return;
  grow(s, block * THREAT_COUNT + threat, 1 / SLOW_YEARS_TO_KNOW);
}

/** Раз в год: давно не приходившее понемногу забывается. */
export function threatsTick(tick: Tick, s: ThreatState): void {
  if (tick.kind !== "year") return;
  const fade = (1 - BASE_SHARE) / (FORGET_YEARS - MEMORY_YEARS);
  for (let i = 0; i < s.known.length; i++) {
    s.quiet[i] = Math.min(FORGET_YEARS, s.quiet[i] + 1);
    if (s.quiet[i] <= MEMORY_YEARS) continue;
    const floor = s.peak[i] * BASE_SHARE;
    if (s.known[i] > floor) s.known[i] = q4(Math.max(floor, s.known[i] - s.peak[i] * fade));
  }
}

/** Проверка сохранённого знания: null, если повреждено. */
export function validateThreats(raw: unknown, blockCount: number): ThreatState | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const ok = (x: unknown, max: number): x is number[] =>
    Array.isArray(x) &&
    x.length === blockCount * THREAT_COUNT &&
    x.every((v) => typeof v === "number" && v >= 0 && v <= max);
  if (!ok(r.known, 1) || !ok(r.peak, 1) || !ok(r.quiet, FORGET_YEARS)) return null;
  return copyThreats({ known: r.known, peak: r.peak, quiet: r.quiet });
}
