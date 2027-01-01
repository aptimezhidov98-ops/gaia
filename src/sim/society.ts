// Жизнь людей по годам, этап 5, кусок 4 («Человечество», п. 3 и 5; «План прототипа ядра», п. 7).
//
// Раз в год:
//   - рост: в регионе хватает и еды, и воды с запасом, людей становится до 1% больше;
//   - убыль: воды меньше нужного или еда кончается, людей становится до 5% меньше;
//   - бегство: регион в нехватке (красный на слое «Показатели»), до 5% в год уходят туда, где хватает;
//     за границу чужого блока в 10 раз меньше и только рядом; пока просто «туго», люди держатся;
//   - медленный отток (0,2%) к соседям, которым живётся заметно лучше;
//   - земля: доли двигаются вслед за людьми (освоение до 1% суши ячейки в год, возврат до 0,5%).
//     Голодные пашут больше и полей не бросают.
// Переселяются по суше и только в обжитые ячейки.
// Технологии блока (этап 6) меняют рост, убыль, бегство и нужду в полях.
// Переселение через границу зависит от отношений блоков (relations.ts).
//
// Своего состояния нет: всё берётся из людей, земли и показателей, которые уже сохраняются.
// Случайности нет. Числа временные, уточняются на прототипе.

import { HOURS_PER_YEAR } from "./clock.ts";
import type { Humans } from "./humans.ts";
import { CATEGORY_COUNT, CITY, FIELD, FORESTRY, LandUse, PASTURE, WILD } from "./landUse.ts";
import { SHORTAGE, type Nature } from "./nature.ts";
import type { Soils } from "./soils.ts";
import type { World } from "./world.ts";
import { NO_EFFECTS, type EffectsOf } from "./effects.ts";
import type { Border } from "./relations.ts";

export interface SocietySources {
  world: Pick<World, "cells" | "terrain" | "regions" | "regionOfCell">;
  humans: Pick<Humans, "populationOf" | "getState" | "restore">;
  nature: Pick<Nature, "foodRateOf" | "waterRateOf" | "foodLevelOf" | "waterLevelOf" | "stockMonthsOf">;
  landUse: Pick<LandUse, "getState" | "restore">;
  soils: Pick<Soils, "fertilityOf">;
  effects?: EffectsOf;
  /** Граница блоков на этот год; без неё переселение через границу обычное. */
  border?: Border;
}

const GROWTH_MAX = 0.01;
const DECLINE_MAX = 0.05;
const LEAVE_MAX = 0.05;
const DRIFT = 0.002;
const BORDER_FACTOR = 0.1;
/** Избыток, при котором рост полный, и недостача, при которой убыль и бегство полные. */
const SURPLUS_FULL = 0.2;
const DEFICIT_FULL = 0.5;
/** Запас еды меньше стольких месяцев считается на исходе (как у красного цвета на слое). */
const STOCK_LOW = 2;
/** Насколько далеко (в ячейках) уходят внутри блока и за его границу. */
const REACH = 6;
const BORDER_REACH = 2;
/** Насколько лучше должно быть у соседа, чтобы туда потихоньку тянулись. */
const DRIFT_GAIN = 0.25;
/** Регион принимает за год не больше этой доли своих людей. */
const INFLOW_MAX = 0.1;
export const OPEN_UP = 0.01;
export const RETURN_BACK = 0.005;
const FIELD_CAP = 0.7;
const PASTURE_CAP = 0.2;
const USED_MAX = 0.9;

const clamp = (x: number, lo = 0, hi = 1): number => Math.max(lo, Math.min(hi, x));
const q3 = (x: number): number => {
  const r = Math.round(x * 1000) / 1000;
  return r === 0 ? 0 : r;
};

/**
 * Целое число людей из дробного прироста или убыли. Доля человека не теряется: в одни годы
 * добавляется один человек, в другие нет, и в среднем выходит ровно нужное. Поэтому растут и
 * совсем маленькие группы. Случайности нет: всё зависит только от года и номера ячейки.
 */
export function wholePeople(change: number, year: number, cell: number): number {
  const whole = Math.floor(change);
  const phase = (year * 0.6180339887498949 + cell * 0.7548776662466927) % 1;
  return whole + (change - whole > phase ? 1 : 0);
}

interface RegionMood {
  food: number;
  score: number;
  deficit: number;
  fleeing: boolean;
  /** Сколько переселенцев регион ещё может принять в этом году. */
  room: number;
}

export function societyTick(tick: { kind: string; hours?: number }, src: SocietySources): void {
  if (tick.kind !== "year") return;
  const moods = readMoods(src);
  stepPeople(src, moods, Math.floor((tick.hours ?? 0) / HOURS_PER_YEAR));
  stepLand(src, moods);
}

function readMoods({ world, humans, nature }: SocietySources): RegionMood[] {
  return world.regions.map((region, r) => {
    let people = 0;
    for (const i of region.cells) people += humans.populationOf(i);
    if (people <= 0) return { food: 1, score: 0, deficit: 0, fleeing: false, room: 0 };
    const food = nature.foodRateOf(r);
    const water = nature.waterRateOf(r);
    const low = nature.stockMonthsOf(r) < STOCK_LOW;
    const deficit = Math.max(0, 1 - water, low ? 1 - food : 0);
    const red = nature.foodLevelOf(r) === SHORTAGE || nature.waterLevelOf(r) === SHORTAGE;
    const score = Math.min(food, water);
    const room = low || score <= 1 ? 0 : Math.floor(people * Math.min(score - 1, INFLOW_MAX));
    return { food, score, deficit, fleeing: red && deficit > 0, room };
  });
}

/** Ближайшая по суше обжитая ячейка не дальше reach шагов, которая подходит под ok; иначе -1. */
function nearest(world: SocietySources["world"], from: number, reach: number, ok: (cell: number) => boolean): number {
  const seen = new Set<number>([from]);
  let front = [from];
  for (let step = 0; step < reach && front.length > 0; step++) {
    const next: number[] = [];
    for (const c of front) {
      for (const n of world.cells[c].neighbors) {
        if (seen.has(n) || world.terrain[n].landShare <= 0) continue;
        seen.add(n);
        if (ok(n)) return n;
        next.push(n);
      }
    }
    front = next;
  }
  return -1;
}

function stepPeople({ world, humans, effects, border }: SocietySources, moods: RegionMood[], year: number): void {
  const state = humans.getState();
  const before = state.population;
  const left = new Array<number>(before.length).fill(0);
  const came = new Array<number>(before.length).fill(0);
  const blockOf = (i: number): number => world.regions[world.regionOfCell[i]].block;

  const send = (from: number, to: number, wanted: number): void => {
    const mood = moods[world.regionOfCell[to]];
    const moved = Math.min(Math.round(wanted), mood.room);
    if (moved <= 0) return;
    mood.room -= moved;
    left[from] += moved;
    came[to] += moved;
    if (blockOf(from) !== blockOf(to)) border?.moved(blockOf(from), blockOf(to), moved);
  };

  for (let i = 0; i < before.length; i++) {
    const people = before[i];
    if (people <= 0) continue;
    const home = world.regionOfCell[i];
    const mood = moods[home];
    const open = (c: number): boolean => {
      const r = world.regionOfCell[c];
      return r !== home && before[c] > 0 && moods[r].room > 0;
    };
    const reachable = (c: number, gain: number): boolean =>
      open(c) && moods[world.regionOfCell[c]].score >= mood.score + gain;
    const gain = mood.fleeing ? 0 : DRIFT_GAIN;
    let to = nearest(world, i, mood.fleeing ? REACH : 1, (c) => reachable(c, gain) && blockOf(c) === blockOf(i));
    let factor = 1;
    if (to < 0) {
      to = nearest(world, i, mood.fleeing ? BORDER_REACH : 1, (c) => reachable(c, gain));
      factor = BORDER_FACTOR;
    }
    if (to < 0) continue;
    if (blockOf(to) !== blockOf(i)) factor *= border?.open(blockOf(i), blockOf(to), mood.fleeing) ?? 1;
    const share = mood.fleeing ? LEAVE_MAX * clamp(mood.deficit / DEFICIT_FULL) * (effects?.(blockOf(i)).move ?? 1) : DRIFT;
    send(i, to, people * share * factor);
  }

  state.population = before.map((people, i) => {
    const mood = moods[world.regionOfCell[i]];
    const stay = people - left[i];
    const e = effects?.(blockOf(i)) ?? NO_EFFECTS;
    const rate =
      mood.deficit > 0
        ? -DECLINE_MAX * e.decline * clamp(mood.deficit / DEFICIT_FULL)
        : GROWTH_MAX * e.growth * clamp((mood.score - 1) / SURPLUS_FULL);
    return Math.max(0, stay + wholePeople(stay * rate, year, i)) + came[i];
  });
  humans.restore(state);
}

function stepLand({ world, humans, landUse, soils, effects }: SocietySources, moods: RegionMood[]): void {
  // Желаемые доли считаются по тому же правилу, что и в начале партии.
  const wanted = new LandUse(world, humans, soils).getState().deep;
  // С технологиями на ту же еду нужно меньше полей и пастбищ.
  const perYield = (i: number): number =>
    humans.populationOf(i) / (effects?.(world.regions[world.regionOfCell[i]].block).food ?? 1);
  const farmed = new LandUse(world, { populationOf: perYield }, soils).getState().deep;
  const state = landUse.getState();
  for (let i = 0; i < world.terrain.length; i++) {
    const k = i * CATEGORY_COUNT;
    const target = wanted.slice(k, k + CATEGORY_COUNT);
    if (target.reduce((a, b) => a + b, 0) < 0.5) continue;
    for (const c of [FIELD, PASTURE]) target[c] = farmed[k + c];
    const mood = moods[world.regionOfCell[i]];
    for (const part of [state.deep, state.strip]) {
      const now = part.slice(k, k + CATEGORY_COUNT);
      if (now.reduce((a, b) => a + b, 0) < 0.5) continue;
      const goal = target.slice();
      if (humans.populationOf(i) > 0 && mood.food < 1) {
        const push = 1 / Math.max(mood.food, 0.5);
        goal[FIELD] = Math.max(now[FIELD], Math.min(FIELD_CAP, goal[FIELD] * push));
        goal[PASTURE] = Math.max(now[PASTURE], Math.min(PASTURE_CAP, goal[PASTURE] * push));
      }
      const used = goal[PASTURE] + goal[FIELD] + goal[FORESTRY] + goal[CITY];
      if (used > USED_MAX) for (const c of [PASTURE, FIELD, FORESTRY, CITY]) goal[c] *= USED_MAX / used;
      moveShares(now, goal).forEach((v, c) => (part[k + c] = v));
    }
  }
  landUse.restore(state);
}

/** Один год движения долей одной части ячейки от now к goal. */
export function moveShares(now: readonly number[], goal: readonly number[]): number[] {
  const uses = [PASTURE, FIELD, FORESTRY, CITY];
  const out = now.slice();
  const rest = (): number => 1 - uses.reduce((a, c) => a + out[c], 0);

  // Заброшенное возвращается в дикую природу.
  const extra = uses.reduce((a, c) => a + Math.max(0, out[c] - goal[c]), 0);
  if (extra > 0) {
    const k = Math.min(1, RETURN_BACK / extra);
    for (const c of uses) if (out[c] > goal[c]) out[c] = q3(out[c] - (out[c] - goal[c]) * k);
  }
  out[WILD] = q3(rest());

  // Нужное осваивается за счёт того, чего в ячейке сейчас больше всего.
  const need = uses.reduce((a, c) => a + Math.max(0, goal[c] - out[c]), 0);
  if (need <= 0) return out;
  const k = Math.min(1, OPEN_UP / need);
  const add = new Map<number, number>();
  for (const c of uses) if (goal[c] > out[c]) add.set(c, q3((goal[c] - out[c]) * k));
  let take = [...add.values()].reduce((a, b) => a + b, 0);
  const donors = [WILD, PASTURE, FIELD, FORESTRY].filter((c) => !add.has(c)).sort((a, b) => out[b] - out[a] || a - b);
  for (const d of donors) {
    const part = Math.min(take, out[d]);
    out[d] = q3(out[d] - part);
    take -= part;
  }
  for (const [c, v] of add) out[c] = q3(out[c] + v);
  // Округление и пустые доноры: лишнее снимается с самой большой доли.
  let wild = q3(rest());
  if (wild < 0) {
    const big = uses.reduce((a, c) => (out[c] > out[a] ? c : a), PASTURE);
    out[big] = q3(out[big] + wild);
    wild = 0;
  }
  out[WILD] = wild;
  return out;
}
