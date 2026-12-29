// Отношения блоков, видимость чужой беды и помощь соседа («Человечество», п. 2, 3 и 8).
// Этап 6, кусок 5.
//
// Устройство в двух словах.
// У соседних блоков есть отношения: хорошие, нейтральные или враждебные. В начале партии они разные
// (зависят от seed) и понемногу меняются: помощь их улучшает, наплыв переселенцев и общая
// нехватка воды портят.
// Беда блока сейчас это нехватка еды или воды. Сосед узнаёт о ней с задержкой: чем дальше
// крупные города и слабее наука и связь наблюдателя, тем позже.
// Узнав, сосед, у которого самого всё в порядке:
//   - хороший: даёт деньги, охотнее принимает людей и чуть-чуть делится знаниями;
//   - нейтральный: даёт меньше денег и принимает людей лишь немного охотнее;
//   - враждебный: не помогает, а переселение к нему и от него всегда замедлено.
// Случайности по ходу партии нет. Числа временные.

import type { Humans } from "./humans.ts";
import type { Nature } from "./nature.ts";
import { TECHS } from "./research.ts";
import { TECH_COUNT } from "./researchState.ts";
import { THREAT_COUNT, type ThreatState } from "./threats.ts";
import type { World } from "./world.ts";

// ---------- временные значения (уточняются на прототипе) ----------
const GOOD_FROM = 0.33;
const BAD_FROM = -0.33;
const START_SPREAD = 0.8;
/** Во сколько раз меняется переселение через границу. */
const HOSTILE_OPEN = 0.4;
const NEUTRAL_SHELTER = 1.2;
const GOOD_SHELTER = 3;
/** Доля средств донора за год помощи. */
const GOOD_GIFT = 0.05;
const NEUTRAL_GIFT = 0.02;
/** Сколько знания за год передаёт хороший сосед, который сам знает не меньше TEACH_FROM. */
const TEACH = 0.005;
const TEACH_FROM = 0.5;
/** Изменения отношений за год. */
const HELP_WARMS = 0.02;
const CROWD_COOLS = 0.04;
const THIRST_COOLS = 0.02;
/** Наплыв: пришедших от соседа за год больше этой доли своих людей. */
const CROWD = 0.005;
/** Беда блока: в нехватке больше этой доли людей. */
const TROUBLE_SHARE = 0.1;
const TROUBLE_MAX = 50;
/** Лет задержки на единицу расстояния (в радианах) без науки и связи. */
const DELAY = 2;
/** Направления «транспорт и связь» и «наука и медицина». */
const LINKS = 3;
const SCIENCE = 4;

export type RelationsWorld = Pick<World, "cells" | "regions" | "regionOfCell" | "blocks">;

const q2 = (x: number): number => Math.round(x * 100) / 100;
const q4 = (x: number): number => Math.round(x * 10000) / 10000;

export function relationName(value: number): "хорошие" | "нейтральные" | "враждебные" {
  if (value >= GOOD_FROM) return "хорошие";
  return value <= BAD_FROM ? "враждебные" : "нейтральные";
}

/** Пары блоков с общей границей, меньший номер первым. */
export function neighborPairs(world: RelationsWorld): [number, number][] {
  const found = new Set<number>();
  const count = world.blocks.length;
  const blockOf = (i: number): number => world.regions[world.regionOfCell[i]].block;
  world.cells.forEach((cell, i) => {
    const a = blockOf(i);
    for (const n of cell.neighbors) {
      const b = blockOf(n);
      if (a < b) found.add(a * count + b);
    }
  });
  return [...found].sort((x, y) => x - y).map((k) => [Math.floor(k / count), k % count]);
}

/** Отношения в начале партии: одни и те же при том же seed. */
function startValue(seed: number, a: number, b: number): number {
  let h = Math.imul((seed | 0) ^ 0x2545f491, 0x9e3779b1) ^ Math.imul(a + 1, 0x85ebca6b) ^ Math.imul(b + 1, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h ^= h >>> 15;
  return q2(((h >>> 0) / 4294967296) * 2 * START_SPREAD - START_SPREAD);
}

/** Отношения двух соседей, от -1 до 1. */
export function relationOf(s: ThreatState | undefined, seed: number, a: number, b: number): number {
  const [x, y] = a < b ? [a, b] : [b, a];
  const flat = s?.research?.ties ?? [];
  for (let k = 0; k + 2 < flat.length; k += 3) if (flat[k] === x && flat[k + 1] === y) return flat[k + 2];
  return startValue(seed, x, y);
}

/** Через сколько лет блок observer узнаёт о беде блока target. */
export function delayYears(
  world: RelationsWorld,
  s: ThreatState | undefined,
  cities: readonly number[],
  observer: number,
  target: number,
): number {
  const of = (block: number): number[] => cities.filter((i) => world.regions[world.regionOfCell[i]].block === block);
  let near = Math.PI / 2;
  let found = false;
  for (const i of of(observer)) {
    for (const j of of(target)) {
      const [p, q] = [world.cells[i].position, world.cells[j].position];
      const angle = Math.acos(Math.max(-1, Math.min(1, p[0] * q[0] + p[1] * q[1] + p[2] * q[2])));
      if (!found || angle < near) near = angle;
      found = true;
    }
  }
  const done = s?.research?.done;
  let levels = 0;
  if (done) {
    TECHS.forEach((t, id) => {
      if ((t.direction === LINKS || t.direction === SCIENCE) && done[observer * TECH_COUNT + id] === 1) levels += 1;
    });
  }
  return (DELAY * near) / (1 + levels / 2);
}

function noticed(
  world: RelationsWorld,
  s: ThreatState | undefined,
  cities: readonly number[],
  observer: number,
  target: number,
): boolean {
  const years = s?.research?.trouble?.[target] ?? 0;
  return years > 0 && years >= delayYears(world, s, cities, observer, target);
}

/** Граница на один год: насколько открыта и сколько людей через неё перешло. */
export interface Border {
  open(from: number, to: number, fleeing: boolean): number;
  moved(from: number, to: number, count: number): void;
  /** Перешедшие за год: по числу на пару «откуда, куда». */
  flows: number[];
}

export function borderOf(world: RelationsWorld, humans: Pick<Humans, "getState">, seed: number): Border {
  const state = humans.getState();
  const cities = state.cities?.ids ?? [];
  const s = state.threats;
  const count = world.blocks.length;
  const near = new Set(neighborPairs(world).map(([a, b]) => a * count + b));
  const flows = new Array<number>(count * count).fill(0);
  return {
    flows,
    open(from, to, fleeing) {
      const touch = near.has(Math.min(from, to) * count + Math.max(from, to));
      const value = touch ? relationOf(s, seed, from, to) : 0;
      if (value <= BAD_FROM) return HOSTILE_OPEN;
      if (!fleeing || !noticed(world, s, cities, to, from)) return 1;
      return value >= GOOD_FROM ? GOOD_SHELTER : NEUTRAL_SHELTER;
    },
    moved(from, to, n) {
      flows[from * count + to] += n;
    },
  };
}

export interface RelationsSources {
  world: RelationsWorld;
  humans: Pick<Humans, "getState" | "restore">;
  nature: Pick<Nature, "foodRateOf" | "waterRateOf" | "stockMonthsOf">;
  seed: number;
}

export function relationsTick(tick: { kind: string }, src: RelationsSources, border: Border | undefined): void {
  if (tick.kind !== "year") return;
  const { world, humans, nature, seed } = src;
  const state = humans.getState();
  const s = state.threats;
  const r = s?.research;
  if (!s || !r) return;
  const count = world.blocks.length;
  const zero = (): number[] => new Array<number>(count).fill(0);

  const people = zero();
  const short = zero();
  const thirsty = zero();
  world.regions.forEach((region, k) => {
    let here = 0;
    for (const i of region.cells) here += state.population[i];
    if (here <= 0) return;
    const b = region.block;
    const water = nature.waterRateOf(k);
    const hungry = nature.stockMonthsOf(k) < 2 && nature.foodRateOf(k) < 0.95;
    people[b] += here;
    if (water < 0.95 || hungry) short[b] += here;
    if (water < 0.95) thirsty[b] += here;
  });
  const bad = (list: number[], b: number): boolean => list[b] > people[b] * TROUBLE_SHARE;
  r.trouble = zero().map((_, b) => (bad(short, b) ? Math.min(TROUBLE_MAX, (r.trouble?.[b] ?? 0) + 1) : 0));

  const cities = state.cities?.ids ?? [];
  const ties: number[] = [];
  for (const [a, b] of neighborPairs(world)) {
    let value = relationOf(s, seed, a, b);
    let helped = false;
    for (const [giver, taker] of [[a, b], [b, a]]) {
      if (value <= BAD_FROM || r.trouble[taker] === 0 || r.trouble[giver] > 0) continue;
      if (!noticed(world, s, cities, giver, taker)) continue;
      const good = value >= GOOD_FROM;
      const gift = q2(state.funds[giver] * (good ? GOOD_GIFT : NEUTRAL_GIFT));
      if (gift > 0) {
        state.funds[giver] = q2(state.funds[giver] - gift);
        state.funds[taker] = q2(state.funds[taker] + gift);
        helped = true;
      }
      if (!good) continue;
      for (let t = 0; t < THREAT_COUNT; t++) {
        const from = giver * THREAT_COUNT + t;
        const to = taker * THREAT_COUNT + t;
        if (s.known[from] < TEACH_FROM || s.known[to] >= s.known[from]) continue;
        s.known[to] = q4(Math.min(s.known[from], s.known[to] + TEACH));
        s.peak[to] = Math.max(s.peak[to], s.known[to]);
        s.quiet[to] = 0;
      }
    }
    if (helped) value += HELP_WARMS;
    const flows = border?.flows;
    if (flows && (flows[a * count + b] > people[b] * CROWD || flows[b * count + a] > people[a] * CROWD)) value -= CROWD_COOLS;
    if (bad(thirsty, a) && bad(thirsty, b)) value -= THIRST_COOLS;
    ties.push(a, b, q2(Math.max(-1, Math.min(1, value))));
  }
  r.ties = ties;
  humans.restore(state);
}

/** Строка для сведений о ячейке: отношения блока с соседями и его беда. */
export function relationsLine(
  world: RelationsWorld,
  humans: Pick<Humans, "getState">,
  seed: number,
  block: number,
): string {
  const state = humans.getState();
  const s = state.threats;
  const cities = state.cities?.ids ?? [];
  const others = neighborPairs(world)
    .filter((p) => p.includes(block))
    .map(([a, b]) => (a === block ? b : a));
  const list = others.map((o) => `блок ${o} ${relationName(relationOf(s, seed, block, o))}`).join(", ");
  const years = s?.research?.trouble?.[block] ?? 0;
  if (years === 0) return `отношения: ${list}`;
  const know = others.filter((o) => noticed(world, s, cities, o, block));
  return `отношения: ${list} · нехватка ${years}-й год, знают: ${know.length ? know.map((o) => `блок ${o}`).join(", ") : "пока никто"}`;
}
