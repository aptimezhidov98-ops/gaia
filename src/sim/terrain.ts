// Временная карта планеты: несколько материков, острова и горные хребты,
// заданные прямо в коде. Одинакова в каждой партии, случайности нет.
// Потом заранее подготовленная настоящая карта встанет на это же место:
// остальной код читает только результат (Terrain), а не способ его получения.
import type { Cell } from "./grid.ts";

export type Surface = "sea" | "plain" | "mountains";

export interface Terrain {
  /** Высота в метрах: у суши плюс, у морского дна минус. */
  height: number;
  /** Тип поверхности по преобладающей части ячейки. */
  surface: Surface;
  /** Доля суши: 0 (вся вода) ... 1 (вся суша). */
  landShare: number;
}

/** Прибрежная полоса: около пятой части суши ячейки (архитектурный документ, п. 2). */
export const COASTAL_STRIP_SHARE = 0.2;

/** Высота, с которой поверхность считается горами. Временное значение. */
const MOUNTAIN_HEIGHT = 2000;

/** Половина ширины береговой полосы в радианах (примерно полячейки). */
const COAST_WIDTH = 0.07;

type Vec = [number, number, number];

interface Blob {
  lat: number;
  lon: number;
  /** Радиус в градусах дуги. */
  radius: number;
}

interface Range extends Blob {
  /** Добавка высоты в центре хребта, метры. */
  rise: number;
}

const CONTINENTS: Blob[] = [
  { lat: 45, lon: -100, radius: 28 },
  { lat: -15, lon: -60, radius: 22 },
  { lat: 50, lon: 60, radius: 35 },
  { lat: 5, lon: 20, radius: 25 },
  { lat: -25, lon: 135, radius: 15 },
  { lat: -90, lon: 0, radius: 18 },
  { lat: 20, lon: -155, radius: 6 },
  { lat: -42, lon: 172, radius: 7 },
];

const RANGES: Range[] = [
  { lat: 45, lon: -112, radius: 10, rise: 3000 },
  { lat: -20, lon: -68, radius: 9, rise: 4000 },
  { lat: 32, lon: 85, radius: 10, rise: 5000 },
  { lat: 45, lon: 15, radius: 6, rise: 2500 },
  { lat: 8, lon: 38, radius: 6, rise: 2500 },
];

const DEG = Math.PI / 180;

function toVec(latDeg: number, lonDeg: number): Vec {
  const lat = latDeg * DEG;
  const lon = lonDeg * DEG;
  return [Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon)];
}

function angle(a: Vec, b: Vec): number {
  const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  return Math.acos(Math.max(-1, Math.min(1, dot)));
}

const continentCenters = CONTINENTS.map((c) => toVec(c.lat, c.lon));
const rangeCenters = RANGES.map((r) => toVec(r.lat, r.lon));

export function buildTerrain(cells: Cell[]): Terrain[] {
  return cells.map((cell) => {
    const p = cell.position;

    // Насколько точка «внутри» ближайшего материка (в радианах; минус = в море).
    let cover = -Infinity;
    CONTINENTS.forEach((c, i) => {
      cover = Math.max(cover, c.radius * DEG - angle(p, continentCenters[i]));
    });
    // Небольшая неровность берегов, без случайности.
    cover += 0.12 * Math.sin(5 * p[0] + 1.3) * Math.sin(4 * p[1] + 2.1) * Math.sin(6 * p[2] + 0.7);

    let landShare = Math.max(0, Math.min(1, 0.5 + cover / (2 * COAST_WIDTH)));
    if (landShare < 0.02) landShare = 0;
    if (landShare > 0.98) landShare = 1;
    landShare = Math.round(landShare * 100) / 100;

    let height: number;
    if (landShare > 0) {
      height = 50 + Math.max(cover, 0) * 2500;
      RANGES.forEach((r, i) => {
        const d = angle(p, rangeCenters[i]) / (r.radius * DEG);
        height += r.rise * Math.max(0, 1 - d);
      });
    } else {
      height = -(200 + 3800 * Math.min(1, Math.max(0, -cover) / 0.5));
    }
    height = Math.round(height);

    const surface: Surface =
      landShare >= 0.5 ? (height >= MOUNTAIN_HEIGHT ? "mountains" : "plain") : "sea";
    return { height, surface, landShare };
  });
}

/** Береговая ячейка: частично суша, частично вода. */
export function isCoastal(t: Terrain): boolean {
  return t.landShare > 0 && t.landShare < 1;
}

/** Деление суши на прибрежную полосу и глубь. У небереговой ячейки полосы нет. */
export function landSplit(t: Terrain): { strip: number; interior: number } {
  if (!isCoastal(t)) return { strip: 0, interior: t.landShare };
  const strip = t.landShare * COASTAL_STRIP_SHARE;
  return { strip, interior: t.landShare - strip };
}
