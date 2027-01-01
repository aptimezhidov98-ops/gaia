// Что беда делает с природой («Геология», п. 6 и 8). Пока только растительный покров:
// он отступает на несколько стадий и потом зарастает сам. Животные и смыв почвы идут за ним.
import type { GameEvent } from "./events.ts";
import type { Cell } from "./grid.ts";

interface Cover {
  disturb(cellId: number, steps: number): void;
}

/** Применяет новые события. Числа временные. */
export function applyEvents(events: readonly GameEvent[], cells: Cell[], cover: Cover): void {
  for (const e of events) {
    if (e.kind === "eruption") {
      cover.disturb(e.cell, e.strength >= 7 ? 4 : e.strength >= 4 ? 2 : 1);
      // Очень сильное извержение задевает и соседей.
      if (e.strength >= 8) for (const n of cells[e.cell].neighbors) cover.disturb(n, 2);
    } else if (e.kind === "landslide" || e.kind === "avalanche") {
      cover.disturb(e.cell, e.strength >= 6 ? 2 : 1);
    }
    // Землетрясение покров не трогает: оно бьёт по постройкам (ущерб людям будет позже).
  }
}
