// Исследования блоков («Человечество», п. 7 и 9.1-9.3). Этап 6, кусок 3.
//
// Раз в год каждый блок:
//   - копит очки: чем больше доля средств, людей и доход, тем быстрее; с пустой казной намного медленнее;
//   - делит их между тремя технологиями из разных направлений;
//   - на свободное место берёт то, что подсказывают беды и склонность (поровну);
//   - учится быстрее там, где рядом нужные ресурсы (до 30%);
//   - разбирает недавно пережитые беды, а с сильной наукой и беды соседей.
// Против понятой беды дешевле, высокая ступень дороже. Тяжёлая беда сразу отдаёт
// одно место защите, накопленные очки не пропадают.
// Эпоха 2 наступает, когда освоено 9 из 11 ступеней эпохи 1 и есть хоть одна в каждом направлении.
// Выбор ветки: земля, нрав блока (зависит от seed) и тревоги. Числа временные.

import type { Geology } from "./geology.ts";
import type { Humans } from "./humans.ts";
import type { Hydrology } from "./hydrology.ts";
import type { Soils } from "./soils.ts";
import type { Vegetation } from "./vegetation.ts";
import type { World } from "./world.ts";
import { INCOME_PER_PERSON } from "./economy.ts";
import { effectsOf } from "./effects.ts";
import { isCoastal } from "./terrain.ts";
import { worryOf } from "./outlook.ts";
import { neighborPairs, relationName } from "./relations.ts";import { newResearch, SLOT_COUNT, TECH_COUNT, type ResearchState } from "./researchState.ts";
import {
  CALM_SHARES, knowledgeOf, MEMORY_YEARS, newThreats, noteEvent, SHARE_COUNT, sharesOf, STRONG_MIN,
  THREAT_COUNT, THREAT_NAMES, type ThreatState,
} from "./threats.ts";

type Threat = (typeof THREAT_NAMES)[number];
export interface Tech {
  name: string;
  /** Направление 0-5 («Человечество», п. 9.1). */
  direction: number;
  epoch: 1 | 2;
  /** Ступень внутри направления; у двух веток развилки ступень общая. */
  step: number;
  /** От каких угроз защищает. */
  guards: number[];
}

const tech = (direction: number, epoch: 1 | 2, step: number, name: string, ...guards: Threat[]): Tech => ({
  name, direction, epoch, step, guards: guards.map((g) => THREAT_NAMES.indexOf(g)),
});

export const TECHS: readonly Tech[] = [
  tech(0, 1, 0, "земледелие и плуг"),
  tech(0, 1, 1, "орошение", "засуха", "нехватка воды"),
  tech(0, 2, 2, "севооборот и техника", "вредители"),
  tech(0, 2, 3, "водопровод и колодцы", "засуха", "нехватка воды"),
  tech(0, 2, 4, "удобрения и химия"),
  tech(0, 2, 4, "бережное земледелие", "падение плодородия"),
  tech(1, 1, 0, "металлы и ремесло"),
  tech(1, 1, 1, "добыча"),
  tech(1, 2, 2, "фабрики и паровой двигатель"),
  tech(1, 2, 3, "уголь и нефть"),
  tech(1, 2, 3, "гидро- и ветроэнергия", "потепление", "загрязнение"),
  tech(2, 1, 0, "города и каменное строительство", "землетрясение", "ураган", "смерч", "дерехо"),
  tech(2, 2, 1, "сталь и бетон", "землетрясение", "ураган"),
  tech(2, 2, 2, "инженерия водных сооружений", "наводнение", "штормовой нагон", "рост моря", "цунами"),
  tech(2, 2, 3, "санитария и канализация", "загрязнение"),
  tech(3, 1, 0, "дороги и порты"),
  tech(3, 1, 1, "письменность и счёт"),
  tech(3, 1, 2, "рынки и деньги"),
  tech(3, 2, 3, "железные дороги и пароходы"),
  tech(3, 2, 4, "телеграф"),
  tech(4, 1, 0, "календарь и наблюдения"),
  tech(4, 1, 1, "лечение и гигиена"),
  tech(4, 2, 2, "университеты и лаборатории"),
  tech(4, 2, 3, "вакцины и больницы"),
  tech(4, 2, 4, "метеорология", "ураган", "волна жары", "волна холода"),
  tech(5, 1, 0, "мореходство"),
  tech(5, 2, 1, "океанские суда и подводные кабели"),
];
const FERTILIZER = 4;
const CAREFUL = 5;
const COAL = 9;
const CLEAN = 10;
const SCIENCE = 4;

const idOf = (name: string): number => TECHS.findIndex((t) => t.name === name);

// ---------- временные значения (уточняются на прототипе) ----------
/** Цена ступени по эпохе самого блока: эпоха 1 около 1000 лет, эпоха 2 около 300. */
const UNIT = { 1: 112, 2: 22 } as const;
const KNOW_CHEAPER = 0.3;
export const BONUS_MAX = 0.3;
const EPOCH2_NEED = 9;
const WORRY_SCALE = 3;
const FORK_WORRY = 1;
const LAKE_MIN = 200;
/** Ступеней у блока в эпохах 1-2 (развилка считается одной). */
const STEPS_ALL = 25;
/** Какая часть скорости исследований остаётся с пустой казной. */
const BROKE_SPEED = 0.25;
/** Знание в год от разбора своей беды у самого развитого блока. */
const STUDY = 0.02;
/** То же по бедам соседа и потолок знания, полученного таким путём. */
const NEIGHBOR_STUDY = 0.01;
export const NEIGHBOR_CAP = 0.5;
/** Прибавка к разбору от календаря и наблюдений и от метеорологии (для погодных бед). */
const CALENDAR_STUDY = 1.1;
const WEATHER_STUDY = 1.5;
/** Насколько раньше замечает медленные изменения блок с сильной наукой. */
const KEEN_BONUS = 0.35;

const WEATHER: readonly Threat[] = [
  "ураган", "смерч", "дерехо", "песчаная буря", "ледяная буря", "волна жары", "волна холода", "засуха",
];

const q2 = (x: number): number => Math.round(x * 100) / 100;
const q4 = (x: number): number => Math.round(x * 10000) / 10000;
const clamp = (x: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, x));

const isDone = (r: ResearchState, b: number, id: number): boolean => r.done[b * TECH_COUNT + id] === 1;
const stepDone = (r: ResearchState, b: number, t: Tech): boolean =>
  TECHS.some((o, id) => o.direction === t.direction && o.step === t.step && isDone(r, b, id));
/** Сильная наука: освоены университеты и лаборатории. */
const keen = (r: ResearchState, b: number): boolean => isDone(r, b, idOf("университеты и лаборатории"));
/** Доля освоенных ступеней блока. */
const depthOf = (r: ResearchState, b: number): number =>
  r.done.slice(b * TECH_COUNT, (b + 1) * TECH_COUNT).filter((x) => x === 1).length / STEPS_ALL;

export function epochOf(r: ResearchState, b: number): 1 | 2 {
  const first = TECHS.map((t, id) => ({ t, id })).filter(({ t, id }) => t.epoch === 1 && isDone(r, b, id));
  const directions = new Set(first.map(({ t }) => t.direction)).size;
  return first.length >= EPOCH2_NEED && directions === 6 ? 2 : 1;
}

/** Следующая ступень направления, доступная блоку (две на развилке, ни одной, если рано или всё освоено). */
function nextIn(r: ResearchState, b: number, direction: number): number[] {
  const open = TECHS.map((t, id) => ({ t, id })).filter(({ t }) => t.direction === direction && !stepDone(r, b, t));
  if (open.length === 0) return [];
  const step = Math.min(...open.map(({ t }) => t.step));
  const epoch = epochOf(r, b);
  return open.filter(({ t }) => t.step === step && t.epoch <= epoch).map(({ id }) => id);
}

export function costOf(s: ThreatState, b: number, id: number): number {
  const t = TECHS[id];
  const before = TECHS.filter((o) => o.direction === t.direction && o.epoch === 1).length;
  const base = t.epoch === 1 ? 1 + 0.5 * t.step : 1.5 + 0.5 * (t.step - before);
  const know = Math.max(0, ...t.guards.map((g) => knowledgeOf(s, b, g)));
  const unit = UNIT[s.research ? epochOf(s.research, b) : 1];
  const ties = s.research?.ties ?? [];
  let friend = false;
  for (let k = 0; k + 2 < ties.length; k += 3) {
    const other = ties[k] === b ? ties[k + 1] : ties[k + 1] === b ? ties[k] : -1;
    // Что освоил хороший сосед, изучать на четверть дешевле.
    if (other >= 0 && relationName(ties[k + 2]) === "хорошие" && s.research!.done[other * TECH_COUNT + id] === 1) friend = true;
  }
  return unit * base * (1 - KNOW_CHEAPER * know) * (friend ? 0.75 : 1);}

/** Отдаёт одно место защите, которую требует тяжёлая беда. */
function applyAlarm(s: ThreatState, r: ResearchState, b: number): void {
  const goal = r.alarm[b];
  if (goal < 0) return;
  if (stepDone(r, b, TECHS[goal])) {
    r.alarm[b] = -1;
    return;
  }
  const at = b * SLOT_COUNT;
  const slots = r.slots.slice(at, at + SLOT_COUNT);
  if (slots.some((id) => id >= 0 && TECHS[id].direction === TECHS[goal].direction)) return;
  const open = nextIn(r, b, TECHS[goal].direction);
  if (open.length === 0) return;
  let place = slots.indexOf(-1);
  if (place < 0) {
    const ready = slots.map((id) => r.points[b * TECH_COUNT + id] / costOf(s, b, id));
    place = ready.indexOf(Math.min(...ready));
  }
  r.slots[at + place] = open.includes(goal) ? goal : open[0];
}

/** Беда для блока: знание растёт, а тяжёлая сразу меняет исследования. События этапа 7 зовут эту функцию. */
export function noteDisaster(s: ThreatState, b: number, threat: number, strength: number): void {
  noteEvent(s, b, threat, strength);
  if (strength < STRONG_MIN) return;
  const r = (s.research ??= newResearch(s.shares.length / SHARE_COUNT));
  const epoch = epochOf(r, b);
  const goal = TECHS.findIndex((t) => t.guards.includes(threat) && t.epoch <= epoch && !stepDone(r, b, t));
  if (goal < 0) return;
  r.alarm[b] = goal;
  applyAlarm(s, r, b);
}

export interface ResearchSources {
  world: Pick<World, "cells" | "terrain" | "regions" | "regionOfCell" | "blocks">;
  humans: Pick<Humans, "getState" | "restore" | "inclinationOf">;
  water: Pick<Hydrology, "isRiver" | "lakeOf">;
  soils: Pick<Soils, "fertilityOf">;
  geology: Pick<Geology, "reserveOf">;
  vegetation: Pick<Vegetation, "stageOf">;
}

/**
 * Для каждого блока насколько он богат нужным для каждого направления: 0-1, 0.5 как в среднем по планете.
 * В конце отдельно плодородие [6] и пресная вода [7]: по ним блок выбирает ветку.
 */
export function resourcesOf(src: ResearchSources, cities: readonly number[]): number[][] {
  const { world } = src;
  // суша, плодородие, пресная вода, недра, лес, порты, берег, города
  const sums = world.blocks.map(() => new Array<number>(8).fill(0));
  world.terrain.forEach((t, i) => {
    const land = t.landShare;
    if (!(land > 0)) return;
    const v = sums[world.regions[world.regionOfCell[i]].block];
    const river = src.water.isRiver(i);
    const coast = isCoastal(t) || world.cells[i].neighbors.some((w) => world.terrain[w].landShare === 0);
    v[0] += land;
    v[1] += (land * src.soils.fertilityOf(i)) / 100;
    if (river || src.water.lakeOf(i) > LAKE_MIN) v[2] += land;
    v[3] += src.geology.reserveOf(i);
    if (src.vegetation.stageOf(i) >= 3) v[4] += land;
    if (river || coast) v[5] += land;
    if (coast) v[6] += land;
  });
  for (const i of cities) sums[world.regions[world.regionOfCell[i]].block][7]++;
  const total = sums.reduce((a, v) => a.map((x, k) => x + v[k]), new Array<number>(8).fill(0));
  return sums.map((v) => {
    const rel = (k: number): number => {
      const own = k === 7 ? v[7] : v[0] > 0 ? v[k] / v[0] : 0;
      const mean = k === 7 ? total[7] / sums.length : total[0] > 0 ? total[k] / total[0] : 0;
      return mean > 0 ? clamp(own / (2 * mean), 0, 1) : 0;
    };
    return [(rel(1) + rel(2)) / 2, rel(3), (rel(4) + rel(3)) / 2, rel(5), rel(7), rel(6), rel(1), rel(2)];
  });
}

const worry = (s: ThreatState, b: number, threats: readonly number[]): number =>
  Math.max(0, ...threats.map((t) => worryOf(s, b, t)));

/** Нрав блока для развилки, 0-1: выше 0.5 бережливее. Следует из склонностей, а они из seed. */
function temper(src: ResearchSources, b: number, fork: number): number {
  let h = Math.imul(b * 2 + fork + 1, 0x9e3779b1);
  for (let d = 0; d < 6; d++) h = Math.imul(h ^ Math.round(src.humans.inclinationOf(b, d) * 1e6), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 15), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Какую ветку берёт блок: земля направляет, нрав отклоняет, тревога главнее всего. */
function branch(src: ResearchSources, s: ThreatState, b: number, open: number[], rich: number[]): number {
  const of = (...names: Threat[]): number => worry(s, b, names.map((n) => THREAT_NAMES.indexOf(n)));
  const careful = open.includes(CAREFUL);
  // поля: богатую почву берегут; энергия: реки против недр
  const land = clamp(careful ? 4 * (rich[6] - 0.5) : 2 * (rich[7] - rich[1]), -1, 1);
  const alarm = careful ? of("падение плодородия", "загрязнение") : of("потепление", "загрязнение");
  const score = land + temper(src, b, careful ? 0 : 1) - 0.5 + (2 * alarm) / FORK_WORRY;
  if (careful) return score > 0 ? CAREFUL : FERTILIZER;
  return score > 0 ? CLEAN : COAL;
}

/** Заполняет свободные места: беды и склонность весят поровну. */
function fill(src: ResearchSources, s: ThreatState, r: ResearchState, b: number, rich: number[]): void {
  const at = b * SLOT_COUNT;
  for (let k = 0; k < SLOT_COUNT; k++) {
    if (r.slots[at + k] >= 0) continue;
    const busy = r.slots.slice(at, at + SLOT_COUNT).filter((id) => id >= 0).map((id) => TECHS[id].direction);
    let best = -1;
    let bestScore = -Infinity;
    for (let d = 0; d < 6; d++) {
      if (busy.includes(d)) continue;
      const open = nextIn(r, b, d);
      if (open.length === 0) continue;
      const started = open.find((id) => r.points[b * TECH_COUNT + id] > 0);
      const id = started ?? (open.length > 1 ? branch(src, s, b, open, rich) : open[0]);
      // при равенстве вперёд идёт отстающее направление
      const score = src.humans.inclinationOf(b, d) + Math.min(1, worry(s, b, TECHS[id].guards) / WORRY_SCALE) - 0.001 * TECHS[id].step;
      if (score > bestScore) [best, bestScore] = [id, score];
    }
    r.slots[at + k] = best;
  }
}

/**
 * Наука разбирает беды («Человечество», п. 7). Свои, пока память о них свежа.
 * С сильной наукой ещё и соседские: они дают знание только до NEIGHBOR_CAP.
 * Чем развитее блок, тем слабее прибавка от каждой следующей ступени.
 */
function study(s: ThreatState, r: ResearchState, b: number, neighbors: readonly number[]): void {
  const power = Math.sqrt(depthOf(r, b)) * (isDone(r, b, idOf("календарь и наблюдения")) ? CALENDAR_STUDY : 1);
  if (power <= 0) return;
  const forecast = isDone(r, b, idOf("метеорология"));
  for (let t = 0; t < THREAT_COUNT; t++) {
    const i = b * THREAT_COUNT + t;
    const boost = forecast && WEATHER.includes(THREAT_NAMES[t]) ? WEATHER_STUDY : 1;
    if (s.peak[i] > 0 && s.quiet[i] <= MEMORY_YEARS && s.known[i] < 1) {
      s.known[i] = q4(Math.min(1, s.known[i] + STUDY * power * boost));
      s.peak[i] = Math.max(s.peak[i], s.known[i]);
    }
    if (!keen(r, b)) continue;
    for (const n of neighbors) {
      const j = n * THREAT_COUNT + t;
      if (s.quiet[j] > MEMORY_YEARS || s.known[j] <= s.known[i] || s.known[i] >= NEIGHBOR_CAP) continue;
      s.known[i] = q4(Math.min(NEIGHBOR_CAP, s.known[j], s.known[i] + NEIGHBOR_STUDY * power * boost));
      s.peak[i] = Math.max(s.peak[i], s.known[i]);
      s.quiet[i] = 0;
    }
  }
}

export function researchTick(tick: { kind: string }, src: ResearchSources): void {
  if (tick.kind !== "year") return;
  const { world, humans } = src;
  const state = humans.getState();
  const count = world.blocks.length;
  const s = (state.threats ??= newThreats(count));
  const r = (s.research ??= newResearch(count));
  const people = new Array<number>(count).fill(0);
  state.population.forEach((p, i) => (people[world.regions[world.regionOfCell[i]].block] += p));
  if (r.ref <= 0) r.ref = Math.round(people.reduce((a, p) => a + p, 0) / count);
  const rich = resourcesOf(src, state.cities?.ids ?? []);
  const pairs = neighborPairs(world);

  for (let b = 0; b < count; b++) {
    if (people[b] <= 0 || r.ref <= 0) continue;
    study(s, r, b, pairs.filter((p) => p.includes(b)).map(([x, y]) => (x === b ? y : x)));
    applyAlarm(s, r, b);
    fill(src, s, r, b, rich[b]);
    const at = b * SLOT_COUNT;
    const active = r.slots.slice(at, at + SLOT_COUNT).filter((id) => id >= 0);
    if (active.length === 0) continue;
    const share = sharesOf(s, b).research;
    const effects = effectsOf(s, b);
    // Наука стоит денег: доход растит и траты, и отдачу; без денег дело почти встаёт.
    const cost = people[b] * INCOME_PER_PERSON * effects.income * 12 * share;
    const paid = cost > 0 ? clamp(state.funds[b] / cost, 0, 1) : 1;
    const speed =
      Math.sqrt(share / CALM_SHARES[1]) *
      clamp((people[b] / r.ref) ** 0.25, 0.5, 1.5) *
      Math.sqrt(effects.income) *
      effects.research *
      (BROKE_SPEED + (1 - BROKE_SPEED) * paid);
    state.funds[b] = q2(Math.max(0, state.funds[b] - cost));
    for (const id of active) {
      const i = b * TECH_COUNT + id;
      r.points[i] = q2(r.points[i] + (speed / active.length) * (1 + BONUS_MAX * rich[b][TECHS[id].direction]));
      if (r.points[i] >= costOf(s, b, id)) {
        r.done[i] = 1;
        r.slots[r.slots.indexOf(id, at)] = -1;
      }
    }
    applyAlarm(s, r, b);
    fill(src, s, r, b, rich[b]);
  }
  humans.restore(state);
}

/**
 * Насколько рано блок замечает медленные изменения, 0 и выше: доля освоенных ступеней,
 * а сильная наука видит надвигающееся ещё раньше. Читает оценка угроз.
 */
export function developmentOf(s: ThreatState, blockCount: number): number[] {
  return Array.from({ length: blockCount }, (_, b) => {
    const r = s.research;
    if (!r) return 0;
    return depthOf(r, b) + (keen(r, b) ? KEEN_BONUS : 0);
  });
}

/** Строка для сведений о ячейке. */
export function researchLine(s: ThreatState, b: number): string {
  const r = s.research;
  const parts = !r ? [] : r.slots.slice(b * SLOT_COUNT, (b + 1) * SLOT_COUNT)
    .filter((id) => id >= 0)
    .map((id) => `${TECHS[id].name} ${Math.min(99, Math.floor((100 * r.points[b * TECH_COUNT + id]) / costOf(s, b, id)))}%`);
  return `эпоха блока: ${r ? epochOf(r, b) : 1} · изучают: ${parts.length ? parts.join(", ") : "пока ничего"}`;
}
