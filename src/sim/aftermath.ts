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

// ---------- завал на реке («Гидрология», п. 3) ----------

interface Traces {
  tracesOf(cell: number): readonly { kind: string; strength: number; year: number }[];
  year: number;
}

/** Ячейки, где оползень сейчас держит реку: столько лет, какова его сила. Потом вода прорывает завал. */
export function riverBlocks(events: Traces, cellCount: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < cellCount; i++) {
    const held = events.tracesOf(i).some((t) => t.kind === "landslide" && events.year - t.year < t.strength);
    if (held) out.push(i);
  }
  return out;
}

/** Внутренние числа гидрологии, которые завал временно меняет. Те же пороги, что в hydrology.ts. */
interface Routed {
  dir: number[];
  st: { flowAvg: number[]; river: number[] };
}
const RIVER_OFF = 70;
/** Во столько раз быстрее обычного пересыхает река ниже завала, чтобы это было видно. */
const DRY_FASTER = 5;

/** Месяц воды с завалами: перекрытая ячейка никуда не отдаёт воду, над завалом копится озеро. */
export function withRiverBlocks(hydrology: object, blocked: readonly number[], step: () => void): void {
  const h = hydrology as unknown as Routed;
  const saved = blocked.map((b) => h.dir[b]);
  const below = new Set<number>();
  for (const b of blocked) {
    for (let c = h.dir[b]; c >= 0 && !below.has(c); c = h.dir[c]) below.add(c);
  }
  const before = new Map([...below].map((c) => [c, h.st.flowAvg[c]]));
  for (const b of blocked) h.dir[b] = -1;
  step();
  blocked.forEach((b, k) => (h.dir[b] = saved[k]));
  for (const [c, old] of before) {
    const now = h.st.flowAvg[c];
    if (now >= old) continue;
    const dried = Math.round(Math.max(0, old + DRY_FASTER * (now - old)) * 100) / 100;
    h.st.flowAvg[c] = dried;
    if (dried < RIVER_OFF) h.st.river[c] = 0;
  }
}
