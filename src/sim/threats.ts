// Знание блоков об угрозах и их тревоги («Человечество», п. 6-7). Этап 6, куски 1-3.
// На каждый блок и тип угрозы:
//   - знание 0-1 (1 значит, что причина понята): растёт от пережитых бед, со временем забывается;
//   - груз недавних бед: чем свежее и сильнее беды, тем он больше, за тихие годы тает.
// Здесь же лежат доли средств блока, привычная норма регионов (outlook.ts) и исследования (research.ts).

import type { Tick } from "./clock.ts";
import { copyResearch, validateResearch, type ResearchState } from "./researchState.ts";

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
/** Какая часть груза недавних бед остаётся через год. */
export const LOAD_KEEP = 0.9;
/** Груз за год медленной беды (обычная разовая беда даёт 1). */
export const SLOW_LOAD = 0.5;
/** Доли средств в спокойное время: защита, исследования, восстановление. Остальное идёт на развитие. */
export const CALM_SHARES = [0.05, 0.05, 0.1] as const;
export const SHARE_COUNT = CALM_SHARES.length;
/** Наибольшая доля всех трёх вместе. */
export const DEFENCE_MAX = 0.5;
/** Сколько чисел привычной нормы на регион. */
export const HABIT_COUNT = 5;
const LOAD_LIMIT = 1_000_000;

export interface ThreatState {
  /** Знание: по THREAT_COUNT чисел на блок, подряд по блокам. */
  known: number[];
  /** Наибольшее достигнутое знание. */
  peak: number[];
  /** Сколько лет прошло без такой беды. */
  quiet: number[];
  /** Груз недавних бед. */
  load: number[];
  /** Доли средств: по SHARE_COUNT чисел на блок (защита, исследования, восстановление). */
  shares: number[];
  /** Привычная норма: по HABIT_COUNT чисел на регион; пусто до первого года. */
  habit: number[];
  /** Исследования блоков (появляются в первый год). */
  research?: ResearchState;
}

const q4 = (x: number): number => Math.round(x * 10000) / 10000;

const calmShares = (blockCount: number): number[] => {
  const out: number[] = [];
  for (let b = 0; b < blockCount; b++) out.push(...CALM_SHARES);
  return out;
};

export function newThreats(blockCount: number): ThreatState {
  const zero = (): number[] => new Array<number>(blockCount * THREAT_COUNT).fill(0);
  return { known: zero(), peak: zero(), quiet: zero(), load: zero(), shares: calmShares(blockCount), habit: [] };
}

export function copyThreats(s: ThreatState): ThreatState {
  return {
    known: s.known.slice(), peak: s.peak.slice(), quiet: s.quiet.slice(),
    load: s.load.slice(), shares: s.shares.slice(), habit: s.habit.slice(),
    ...(s.research ? { research: copyResearch(s.research) } : {}),
  };
}

export function knowledgeOf(s: ThreatState, block: number, threat: number): number {
  return s.known[block * THREAT_COUNT + threat];
}

export function loadOf(s: ThreatState, block: number, threat: number): number {
  return s.load[block * THREAT_COUNT + threat];
}

/** Доли средств блока. */
export function sharesOf(s: ThreatState, block: number): { protection: number; research: number; restoration: number; development: number } {
  const i = block * SHARE_COUNT;
  const [protection, research, restoration] = [s.shares[i], s.shares[i + 1], s.shares[i + 2]];
  return { protection, research, restoration, development: q4(1 - protection - research - restoration) };
}

/** Доля средств на восстановление (без состояния угроз: как в спокойное время). */
export function restorationShare(s: ThreatState | undefined, block: number): number {
  return s ? s.shares[block * SHARE_COUNT + 2] : CALM_SHARES[2];
}

export function strengthWeight(strength: number): number {
  if (strength >= STRONG_MIN) return 2;
  return strength <= WEAK_MAX ? 0.5 : 1;
}

function grow(s: ThreatState, i: number, gain: number, weight: number): void {
  s.known[i] = q4(Math.min(1, s.known[i] + gain));
  s.peak[i] = Math.max(s.peak[i], s.known[i]);
  s.quiet[i] = 0;
  s.load[i] = q4(Math.min(LOAD_LIMIT, s.load[i] + weight));
}

/** Блок пережил событие (только знание; события вызывают noteDisaster из research.ts). */
export function noteEvent(s: ThreatState, block: number, threat: number, strength: number): void {
  if (threat >= SLOW_FIRST) return;
  const w = strengthWeight(strength);
  grow(s, block * THREAT_COUNT + threat, w / EVENTS_TO_KNOW, w);
}

/** Год заметного медленного изменения. */
export function noteSlowYear(s: ThreatState, block: number, threat: number): void {
  if (threat < SLOW_FIRST) return;
  grow(s, block * THREAT_COUNT + threat, 1 / SLOW_YEARS_TO_KNOW, SLOW_LOAD);
}

/** Раз в год: давно не приходившее понемногу забывается, груз бед тает. */
export function threatsTick(tick: Tick, s: ThreatState): void {
  if (tick.kind !== "year") return;
  const fade = (1 - BASE_SHARE) / (FORGET_YEARS - MEMORY_YEARS);
  for (let i = 0; i < s.known.length; i++) {
    s.load[i] = q4(s.load[i] * LOAD_KEEP);
    s.quiet[i] = Math.min(FORGET_YEARS, s.quiet[i] + 1);
    if (s.quiet[i] <= MEMORY_YEARS) continue;
    const floor = s.peak[i] * BASE_SHARE;
    if (s.known[i] > floor) s.known[i] = q4(Math.max(floor, s.known[i] - s.peak[i] * fade));
  }
}

/** Проверка сохранённого знания: null, если повреждено. В сохранении прошлого формата части нет: берутся начальные. */
export function validateThreats(raw: unknown, blockCount: number): ThreatState | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const list = (x: unknown, lo: number, hi: number): x is number[] =>
    Array.isArray(x) && x.every((v) => typeof v === "number" && v >= lo && v <= hi);
  const ok = (x: unknown, length: number, max: number): x is number[] => list(x, 0, max) && x.length === length;
  const size = blockCount * THREAT_COUNT;
  if (!ok(r.known, size, 1) || !ok(r.peak, size, 1) || !ok(r.quiet, size, FORGET_YEARS)) return null;
  const fresh = newThreats(blockCount);
  const load = r.load === undefined ? fresh.load : r.load;
  const shares = r.shares === undefined ? fresh.shares : r.shares;
  const habit = r.habit === undefined ? fresh.habit : r.habit;
  if (!ok(load, size, LOAD_LIMIT) || !ok(shares, blockCount * SHARE_COUNT, DEFENCE_MAX)) return null;
  if (!list(habit, -1e9, 1e9) || habit.length % HABIT_COUNT !== 0) return null;
  const research = r.research === undefined ? undefined : validateResearch(r.research, blockCount);
  if (research === null) return null;
  return copyThreats({ known: r.known, peak: r.peak, quiet: r.quiet, load, shares, habit, ...(research ? { research } : {}) });
}
