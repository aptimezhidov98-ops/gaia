// Действие технологий на мир («Человечество», п. 9.2-9.3 и 11). Этап 6, кусок 4а.
// Своего состояния нет: всё выводится из освоенных технологий блока.
// Освоив эпоху 2, блок кормит с той же земли в 2 раза больше людей. Числа временные.

import { TECHS } from "./research.ts";
import { TECH_COUNT } from "./researchState.ts";
import type { ThreatState } from "./threats.ts";

export interface Effects {
  /** Множители: урожай, вода, рост людей, убыль, бегство, доход, добыча, грязь, выбросы. */
  food: number; water: number; growth: number; decline: number; move: number;
  income: number; ore: number; dirt: number; emission: number;
  /** Прибавка к запасу еды, месяцев. */
  stock: number;
  /** Множитель скорости исследований. */
  research: number;
}
export type EffectsOf = (block: number) => Effects;

export const NO_EFFECTS: Readonly<Effects> = {
  food: 1, water: 1, growth: 1, decline: 1, move: 1, income: 1, ore: 1, dirt: 1, emission: 1, stock: 0, research: 1,
};

/** Эти числа перемножаются, остальные складываются. */
const TIMES: readonly (keyof Effects)[] = ["decline", "move", "dirt", "emission"];

const TABLE: Record<string, Partial<Effects>> = {
  "земледелие и плуг": { food: 0.25, stock: 3 },
  "орошение": { water: 0.25 },
  "севооборот и техника": { food: 0.25 },
  "водопровод и колодцы": { water: 0.75 },
  "удобрения и химия": { food: 0.45, dirt: 2 },
  "бережное земледелие": { food: 0.25, dirt: 0.7 },
  "металлы и ремесло": { income: 0.2 },
  "добыча": { ore: 0.5 },
  "фабрики и паровой двигатель": { income: 1, ore: 0.5, dirt: 1.3, emission: 2 },
  "уголь и нефть": { income: 0.4, ore: 0.3, dirt: 1.2, emission: 3 },
  "гидро- и ветроэнергия": { income: 0.2, emission: 0.5 },  "города и каменное строительство": { income: 0.15 },
  "сталь и бетон": { income: 0.15 },
  "санитария и канализация": { decline: 0.8, dirt: 0.7 },
  "дороги и порты": { income: 0.1 },
  "письменность и счёт": { income: 0.1, stock: 3, research: 0.1 },
  "рынки и деньги": { income: 0.2 },
  "железные дороги и пароходы": { move: 1.5, stock: 6 },
  "календарь и наблюдения": { food: 0.05 },
  "лечение и гигиена": { growth: 0.2, decline: 0.9 },
  "университеты и лаборатории": { research: 0.3 },
  "вакцины и больницы": { growth: 0.3, decline: 0.85 },
  "мореходство": { food: 0.05 },
  "океанские суда и подводные кабели": { food: 0.05, income: 0.1 },
};

export function effectsOf(s: ThreatState | undefined, block: number): Effects {
  const out: Effects = { ...NO_EFFECTS };
  const done = s?.research?.done;
  if (!done) return out;
  TECHS.forEach((t, id) => {
    if (done[block * TECH_COUNT + id] !== 1) return;
    for (const [key, v] of Object.entries(TABLE[t.name] ?? {}) as [keyof Effects, number][]) {
      if (TIMES.includes(key)) out[key] *= v;
      else out[key] += v;
    }
  });
  return out;
}
