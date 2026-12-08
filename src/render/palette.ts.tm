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
