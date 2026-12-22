// Цвета слоя «Показатели». Только отображение: на расчёт не влияет.
import { ENOUGH, TIGHT, SHORTAGE, type Nature } from "../sim/nature.ts";
import { mix, type Rgb } from "./palette.ts";

export const INDICATOR_NAMES = ["Еда", "Вода", "Ресурсы", "Устойчивость"];
export const FOOD = 0;
export const WATER = 1;
export const RESOURCES = 2;
export const STABILITY = 3;

const GREEN: Rgb = [0.25, 0.6, 0.27];
const YELLOW: Rgb = [0.95, 0.79, 0.3];
const RED: Rgb = [0.85, 0.25, 0.17];
const PALE: Rgb = [0.93, 0.89, 0.8];
const BROWN: Rgb = [0.4, 0.2, 0.08];

/** Цвет «хватает, туго, нехватка»; где людей нет, остаётся карта. */
export function levelColor(base: Rgb, level: number): Rgb {
  if (level === ENOUGH) return mix(base, GREEN, 0.85);
  if (level === TIGHT) return mix(base, YELLOW, 0.85);
  if (level === SHORTAGE) return mix(base, RED, 0.85);
  return base;
}

/** Цвет суши региона по выбранному показателю. */
export function indicatorColor(base: Rgb, nature: Nature, indicator: number, region: number): Rgb {
  if (indicator === FOOD) return levelColor(base, nature.foodLevelOf(region));
  if (indicator === WATER) return levelColor(base, nature.waterLevelOf(region));
  if (indicator === RESOURCES) return mix(base, mix(PALE, BROWN, nature.resourceRankOf(region)), 0.85);
  const x = Math.max(0, Math.min(1, nature.stabilityOf(region) / 100));
  return mix(base, x < 0.5 ? mix(RED, YELLOW, x * 2) : mix(YELLOW, GREEN, x * 2 - 1), 0.85);
}
