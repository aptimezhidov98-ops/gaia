// Что беда делает с природой («Геология», п. 6 и 8; «Климат и атмосфера», п. 5).
// Растительный покров отступает и потом зарастает сам. Извержение ещё и остужает: пепел
// на год или три, а очень сильное добавляет газы (потом становится чуть теплее).
import type { GameEvent } from "./events.ts";
import type { Cell } from "./grid.ts";

interface Cover {
  disturb(cellId: number, steps: number): void;
}
interface Air {
  addGreenhouse(amount: number): void;
}

// ---------- временные числа ----------
/** С этой силы извержение заметно остужает. */
const ASH_FROM = 5;
/** С этой силы извержение очень сильное. */
const BIG = 8;
const GAS_PER_BIG = 0.02;

/** Применяет новые события. */
export function applyEvents(events: readonly GameEvent[], cells: Cell[], cover: Cover, air?: Air): void {
  for (const e of events) {
    if (e.kind === "eruption") {
      cover.disturb(e.cell, e.strength >= 7 ? 4 : e.strength >= 4 ? 2 : 1);
      // Очень сильное извержение задевает и соседей.
      if (e.strength >= BIG) {
        for (const n of cells[e.cell].neighbors) cover.disturb(n, 2);
        air?.addGreenhouse(GAS_PER_BIG);
      }
    } else if (e.kind === "landslide" || e.kind === "avalanche") {
      cover.disturb(e.cell, e.strength >= 6 ? 2 : 1);
    }
    // Землетрясение покров не трогает: оно бьёт по постройкам (ущерб людям будет позже).
  }
}

/**
 * Воздействие на воздух в этом месяце: океан (base) плюс пепел недавних извержений.
 * Результат пишется в out. Ничего не сохраняется: считается из списка событий.
 */
export function coolByAsh(
  events: readonly GameEvent[],
  month: number,
  cells: Cell[],
  base: readonly number[],
  out: number[],
): void {
  for (let i = 0; i < out.length; i++) out[i] = base[i];
  for (const e of events) {
    if (e.kind !== "eruption" || e.strength < ASH_FROM || e.month === undefined) continue;
    const big = e.strength >= BIG;
    const lasts = big ? 36 : 12;
    const age = month - e.month;
    if (age < 0 || age >= lasts) continue;
    const fade = 1 - age / lasts;
    const degrees = (e.strength - 4) * fade;
    out[e.cell] -= degrees;
    for (const n of cells[e.cell].neighbors) out[n] -= degrees / 2;
    // Очень сильное извержение остужает всю планету.
    if (big) for (let i = 0; i < out.length; i++) out[i] -= 0.3 * (e.strength - 7) * fade;
  }
}

/**
 * Ячейки, где оползень сейчас держит реку («Гидрология», п. 3). Сила 1..10 это столько же лет,
 * потом вода прорывает завал.
 */
export function riverBlocks(events: readonly GameEvent[], month: number): Set<number> {
  const out = new Set<number>();
  for (const e of events) {
    if (e.kind !== "landslide" || e.month === undefined) continue;
    const age = month - e.month;
    if (age >= 0 && age < e.strength * 12) out.add(e.cell);
  }
  return out;
}
