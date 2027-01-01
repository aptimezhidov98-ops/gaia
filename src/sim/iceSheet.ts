// Ледяные щиты при долгом потеплении («Океан», п. 5; «Гидрология», п. 4).
// Обычное таяние (hydrology.ts) видит только тепло выше нуля и щиты почти не трогает.
// Здесь щиты медленно теряют лёд, пока планета заметно теплее исходной: море растёт веками.
import { GREENHOUSE_TEMP_PER_UNIT, SOLAR_TEMP_PER_UNIT } from "./climate.ts";

// ---------- временные числа ----------
/** Потепление, которое щиты выдерживают, °C. */
const SAFE_WARMING = 0.7;
/** Метров моря в год на каждый градус сверх этого. */
const SEA_PER_DEGREE = 0.0016;

/** Внутренние числа гидрологии: лёд по ячейкам и число морских ячеек. */
interface Icy {
  st: { ice: number[] };
  seaCells: number;
}

/** Раз в год. Тает именно запас льда, поэтому ледники на глобусе тоже убывают. */
export function meltIceSheets(
  hydrology: object,
  ocean: { addMelt(meters: number): void },
  air: { greenhouse: number; solar: number },
): void {
  const warming = GREENHOUSE_TEMP_PER_UNIT * air.greenhouse + SOLAR_TEMP_PER_UNIT * air.solar;
  if (!(warming > SAFE_WARMING)) return;
  const h = hydrology as unknown as Icy;
  const ice = h.st.ice;
  const total = ice.reduce((sum, x) => sum + x, 0);
  if (!(total > 0)) return;
  const wanted = SEA_PER_DEGREE * (warming - SAFE_WARMING) * h.seaCells * 1000;
  const share = Math.min(1, wanted / total);
  let removed = 0;
  for (let i = 0; i < ice.length; i++) {
    if (!(ice[i] > 0)) continue;
    const left = Math.round(ice[i] * (1 - share) * 100) / 100;
    removed += ice[i] - left;
    ice[i] = left;
  }
  ocean.addMelt(removed / (h.seaCells * 1000));
}
