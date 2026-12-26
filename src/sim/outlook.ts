// Оценка угроз и доли средств («Человечество», п. 6-7). Этап 6, кусок 2.
//
// Раз в год:
//   1. старое понемногу забывается (threats.ts);
//   2. каждый блок сравнивает свои обжитые регионы с привычным (примерно за 30 лет):
//      плодородие, загрязнение, запасы воды, суша у моря, тепло. Стало хуже порога: это медленная беда.
//      Порог зависит от развития блока: чем развитее, тем раньше замечает, но не меньше предела;
//   3. по свежим бедам и знанию блок сдвигает доли средств на защиту, исследования и восстановление.
// Вредители пока в расчёт не входят: их в мире ещё нет.
// Случайности нет. Числа временные.

import { MONTHS_PER_YEAR, type Tick } from "./clock.ts";
import type { Climate } from "./climate.ts";
import type { Humans } from "./humans.ts";
import type { Hydrology } from "./hydrology.ts";
import type { Soils } from "./soils.ts";
import {
  CALM_SHARES, DEFENCE_MAX, HABIT_COUNT, knowledgeOf, loadOf, noteSlowYear,
  SHARE_COUNT, SLOW_FIRST, THREAT_COUNT, threatsTick, type ThreatState,
} from "./threats.ts";
import type { World } from "./world.ts";

export interface OutlookSources {
  world: Pick<World, "terrain" | "regions" | "blocks">;
  humans: Pick<Humans, "populationOf">;
  climate: Pick<Climate, "getState">;
  soils: Pick<Soils, "fertilityOf" | "pollutionOf">;
  water: Pick<Hydrology, "lakeOf" | "groundOf">;
}

const FERTILITY = SLOW_FIRST;
const POLLUTION = SLOW_FIRST + 1;
const WATER = SLOW_FIRST + 2;
const SEA = SLOW_FIRST + 3;
const WARMING = SLOW_FIRST + 4;

// ---------- временные значения (уточняются на прототипе) ----------
/** Порог тревоги у самого отсталого и самого развитого блока: пункты плодородия или проценты воды. */
export const THRESHOLD_FIRST = 20;
export const THRESHOLD_BEST = 5;
/** За сколько лет привыкают к новому. */
export const HABIT_YEARS = 30;
/** Меньше такого запаса воды (мм) сравнивать не с чем. */
const WATER_MIN = 20;
/** Наибольшее изменение одной доли за год: полная перестройка примерно за 10 лет. */
export const SHARE_STEP = 0.03;
/** Такая сумма тревог даёт наибольшие траты на беды. */
const WORRY_FULL = 5;
/** Сколько тревоги добавляет одна лишь память о понятой беде. */
const MEMORY_WORRY = 0.5;

const q4 = (x: number): number => Math.round(x * 10000) / 10000;
const clamp = (x: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, x));

/** Порог тревоги по развитию блока 0-1. */
export function thresholdFor(development: number): number {
  return THRESHOLD_FIRST - (THRESHOLD_FIRST - THRESHOLD_BEST) * clamp(development, 0, 1);
}

/** Пять чисел региона (плодородие, загрязнение, вода, суша, тепло) и есть ли в нём люди; null без суши. */
function measure(src: OutlookSources, region: number, normT: number[]): { values: number[]; peopled: boolean } | null {
  let land = 0;
  let fertility = 0;
  let pollution = 0;
  let water = 0;
  let warmth = 0;
  let peopled = false;
  for (const i of src.world.regions[region].cells) {
    const share = src.world.terrain[i].landShare;
    if (!(share > 0)) continue;
    let t = 0;
    for (let m = 0; m < MONTHS_PER_YEAR; m++) t += normT[i * MONTHS_PER_YEAR + m];
    land += share;
    fertility += share * src.soils.fertilityOf(i);
    pollution += share * src.soils.pollutionOf(i);
    water += share * (src.water.lakeOf(i) + src.water.groundOf(i));
    warmth += (share * t) / MONTHS_PER_YEAR;
    if (src.humans.populationOf(i) > 0) peopled = true;
  }
  if (land <= 0) return null;
  return { values: [fertility / land, pollution / land, water / land, land, warmth / land], peopled };
}

/** Какие медленные беды видны при таком пороге. */
function noticed(now: number[], usual: number[], limit: number): number[] {
  const out: number[] = [];
  if (usual[0] - now[0] >= limit) out.push(FERTILITY);
  if (now[1] - usual[1] >= limit / 5) out.push(POLLUTION);
  if (usual[2] >= WATER_MIN && ((usual[2] - now[2]) / usual[2]) * 100 >= limit) out.push(WATER);
  if (usual[3] > 0 && ((usual[3] - now[3]) / usual[3]) * 100 >= limit / 5) out.push(SEA);
  if (now[4] - usual[4] >= limit / 10) out.push(WARMING);
  return out;
}

/** Сравнивает регионы с привычным, учит блоки и подвигает привычное. */
function watch(src: OutlookSources, s: ThreatState, development: readonly number[]): void {
  const normT = src.climate.getState().normT;
  const regions = src.world.regions.length;
  const first = s.habit.length !== regions * HABIT_COUNT;
  if (first) s.habit = new Array<number>(regions * HABIT_COUNT).fill(0);
  const seen = src.world.blocks.map(() => new Set<number>());

  for (let r = 0; r < regions; r++) {
    const m = measure(src, r, normT);
    if (!m) continue;
    const at = r * HABIT_COUNT;
    if (first) {
      for (let k = 0; k < HABIT_COUNT; k++) s.habit[at + k] = q4(m.values[k]);
      continue;
    }
    const usual = s.habit.slice(at, at + HABIT_COUNT);
    const block = src.world.regions[r].block;
    if (m.peopled) {
      for (const t of noticed(m.values, usual, thresholdFor(development[block] ?? 0))) seen[block].add(t);
    }
    for (let k = 0; k < HABIT_COUNT; k++) s.habit[at + k] = q4(usual[k] + (m.values[k] - usual[k]) / HABIT_YEARS);
  }

  // Сколько бы регионов ни страдало, за год это один урок на блок.
  seen.forEach((threats, block) => {
    for (const t of [...threats].sort((a, b) => a - b)) noteSlowYear(s, block, t);
  });
}

/** Насколько блок сейчас опасается угрозы: свежие беды плюс память о понятой причине. */
export function worryOf(s: ThreatState, block: number, threat: number): number {
  return loadOf(s, block, threat) + MEMORY_WORRY * knowledgeOf(s, block, threat);
}

/** Куда блок хотел бы направить средства: защита, исследования, восстановление. */
export function targetShares(s: ThreatState, block: number): number[] {
  let total = 0;
  const want = [0, 0, 0];
  for (let t = 0; t < THREAT_COUNT; t++) {
    const w = worryOf(s, block, t);
    if (w <= 0) continue;
    const k = knowledgeOf(s, block, t);
    total += w;
    // Землю лечат восстановлением, от остального защищаются; чего не понимают, то изучают.
    want[t === FERTILITY || t === POLLUTION ? 2 : 0] += w * (0.5 + 0.5 * k);
    want[1] += w * (1 - k);
  }
  const sum = want[0] + want[1] + want[2];
  if (sum <= 0) return [...CALM_SHARES];
  const calm = CALM_SHARES.reduce((a, b) => a + b, 0);
  const extra = (DEFENCE_MAX - calm) * Math.min(1, total / WORRY_FULL);
  return CALM_SHARES.map((base, k) => base + (extra * want[k]) / sum);
}

/** Доли подвигаются к желаемым не быстрее SHARE_STEP за год. */
function moveShares(s: ThreatState, block: number): void {
  const target = targetShares(s, block);
  const at = block * SHARE_COUNT;
  const gap = Math.max(...target.map((t, k) => Math.abs(t - s.shares[at + k])));
  if (gap <= 0) return;
  const part = Math.min(1, SHARE_STEP / gap);
  for (let k = 0; k < SHARE_COUNT; k++) s.shares[at + k] = q4(s.shares[at + k] + (target[k] - s.shares[at + k]) * part);
}

/**
 * Год оценки угроз. development: развитие блоков 0-1; пока технологий нет, у всех 0.
 */
export function outlookTick(tick: Tick, src: OutlookSources, s: ThreatState, development: readonly number[] = []): void {
  if (tick.kind !== "year") return;
  threatsTick(tick, s);
  watch(src, s, development);
  for (let b = 0; b < src.world.blocks.length; b++) moveShares(s, b);
}
