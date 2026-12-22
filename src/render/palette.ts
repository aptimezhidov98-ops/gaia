// Цвета ячеек по карте. Только отображение: на расчёт не влияет.
import type { Terrain } from "../sim/terrain.ts";

export type Rgb = [number, number, number];

const hex = (h: number): Rgb => [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255];
const clamp01 = (x: number): number => Math.max(0, Math.min(1, x));

export const mix = (a: Rgb, b: Rgb, t: number): Rgb => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

const SHALLOW = hex(0x4aa3df);
const DEEP = hex(0x1b4f8f);
const PLAIN = hex(0x6fae5b);
const HILL = hex(0xa9c46a);
const MOUNTAIN = hex(0x7a5c3a);
const SNOW = hex(0xf2f2f2);

export const SELECTED = hex(0xffe35a);
export const WHITE = hex(0xffffff);

export function cellColor(t: Terrain): Rgb {
  if (t.landShare === 0) {
    return mix(SHALLOW, DEEP, clamp01((-t.height - 200) / 3800));
  }
  let land: Rgb;
  if (t.height >= 4000) land = SNOW;
  else if (t.height >= 2000) land = MOUNTAIN;
  else land = mix(PLAIN, HILL, clamp01(t.height / 1500));
  // Береговая ячейка: смесь мелкой воды и суши по доле суши.
  return mix(SHALLOW, land, t.landShare);
}

/** Что показывает глобус: карта местности, слой климата, температура воды, реки и лёд, почвы, растения, животные, люди или земля. */
export type Layer =
  | "map"
  | "temperature"
  | "precipitation"
  | "water"
  | "rivers"
  | "soil"
  | "vegetation"
  | "animals"
  | "people"
  | "land"
  | "indicators";
function gradient(stops: [number, Rgb][], x: number): Rgb {
  if (!(x > stops[0][0])) return stops[0][1];
  if (x >= stops[stops.length - 1][0]) return stops[stops.length - 1][1];  for (let i = 1; i < stops.length; i++) {
    if (x <= stops[i][0]) {
      const [x0, c0] = stops[i - 1];
      const [x1, c1] = stops[i];
      return mix(c0, c1, (x - x0) / (x1 - x0));
    }
  }
  return stops[stops.length - 1][1];
}

const TEMPERATURE_STOPS: [number, Rgb][] = [
  [-30, hex(0x2b3a8f)],
  [-10, hex(0x4aa3df)],
  [0, hex(0xe6f0f5)],
  [12, hex(0x9bcf6a)],
  [22, hex(0xf2c94c)],
  [32, hex(0xd9412c)],
];

const PRECIPITATION_STOPS: [number, Rgb][] = [
  [0, hex(0xd9c27a)],
  [30, hex(0xb9d98c)],
  [80, hex(0x4fae6a)],
  [160, hex(0x1f7fb0)],
  [250, hex(0x213f99)],
];

/** Цвет по температуре воздуха в градусах: от синего (холод) к красному (жара). */
export const temperatureColor = (celsius: number): Rgb => gradient(TEMPERATURE_STOPS, celsius);

/** Цвет по осадкам в мм за месяц: от песочного (сухо) к тёмно-синему (очень влажно). */
export const precipitationColor = (mm: number): Rgb => gradient(PRECIPITATION_STOPS, mm);

/** Что есть в ячейке из пресной воды (для слоя «Реки»). */
export interface WaterView {
  river: boolean;
  lake: number;
  ice: number;
  snow: number;
}

const RIVER = hex(0x1f6fe0);
const LAKE = hex(0x2fb0c9);
const ICE = hex(0xdff3ff);

/** Слой «Реки»: лёд, реки, озёра и снег поверх карты. Остальное остаётся картой. */
export function waterLayerColor(base: Rgb, v: WaterView): Rgb {
  if (v.ice > 0) return mix(base, ICE, 0.85);
  if (v.river) return RIVER;
  if (v.lake > 200) return mix(base, LAKE, 0.9);
  if (v.snow > 20) return mix(base, SNOW, 0.6);
  return base;
}
const FERTILITY_STOPS: [number, Rgb][] = [
  [0, hex(0xc9b38a)],
  [30, hex(0xd8c25a)],
  [60, hex(0x8cbf4a)],
  [100, hex(0x2f7a3a)],
];

/** Цвет по плодородию почвы в процентах: от светло-коричневого (бедная) к тёмно-зелёному (богатая). */
export const fertilityColor = (percent: number): Rgb => gradient(FERTILITY_STOPS, percent);

/** Цвета стадий покрова: голая почва, трава, кустарник, молодой лес, зрелый лес. */
const STAGE_COLORS: Rgb[] = [hex(0xc9b38a), hex(0xb7d35c), hex(0x8aa83e), hex(0x3f9a45), hex(0x1c6b34)];

/** Цвет по стадии растительного покрова (0-4): от светло-коричневого к тёмно-зелёному. */
export const stageColor = (stage: number): Rgb =>
  STAGE_COLORS[Math.max(0, Math.min(STAGE_COLORS.length - 1, Math.round(stage)))];

const ANIMAL_STOPS: [number, Rgb][] = [
  [0, hex(0xf4e3a1)],
  [25, hex(0xf2a541)],
  [55, hex(0xd4572a)],
  [100, hex(0x6b1f1a)],
];

/** Цвет по численности группы животных 0-100: от бледно-жёлтого (мало) к тёмно-красному (много). */
export const animalColor = (amount: number): Rgb => gradient(ANIMAL_STOPS, amount);

/** Слой «Животные»: там, где группы нет, остаётся карта; где есть, цвет плотности поверх карты. */
export function animalLayerColor(base: Rgb, amount: number): Rgb {
  if (!(amount >= 0.05)) return base;
  return mix(base, animalColor(amount), clamp01(0.35 + amount / 40));
}

const PEOPLE_STOPS: [number, Rgb][] = [
  [0, hex(0xf3e5f5)],
  [10000, hex(0xce93d8)],
  [40000, hex(0x8e24aa)],
  [100000, hex(0x4a0072)],
];

/** Цвет по числу людей в ячейке: от бледно-сиреневого (мало) к тёмно-фиолетовому (много). */
export const peopleColor = (count: number): Rgb => gradient(PEOPLE_STOPS, count);

/** Слой «Люди»: там, где людей нет, остаётся карта; где есть, цвет плотности поверх карты. */
export function peopleLayerColor(base: Rgb, count: number): Rgb {
  if (!(count >= 1)) return base;
  return mix(base, peopleColor(count), clamp01(0.45 + count / 60000));
}

/** Цвета категорий земли: дикая природа (не используется, остаётся карта), пастбища, поля, хозяйственный лес, город. */
const LAND_COLORS: Rgb[] = [hex(0x6fae5b), hex(0xa8d672), hex(0xe3c64a), hex(0x1f6b3a), hex(0x8a8f99)];

/** Цвет категории земли по номеру (0 дикая природа, 1 пастбища, 2 поля, 3 хозяйственный лес, 4 город). */
export const landColor = (category: number): Rgb =>
  LAND_COLORS[Math.max(0, Math.min(LAND_COLORS.length - 1, Math.round(category)))];

/**
 * Слой «Земля»: ячейка красится по категории, которой в ней больше всего.
 * Где больше всего дикой природы (и в море) остаётся карта.
 */
export function landLayerColor(base: Rgb, dominant: number): Rgb {
  if (!(dominant >= 1)) return base;
  return mix(base, landColor(dominant), 0.85);
}
