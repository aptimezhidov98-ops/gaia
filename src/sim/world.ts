import { buildGrid, type Cell } from "./grid.ts";
import { partition } from "./partition.ts";
import { buildTerrain, type Terrain } from "./terrain.ts";

export interface Region {
  id: number;
  cells: number[];
  neighbors: number[];
  /** Блок человечества, которому принадлежит регион (ровно один). */
  block: number;
}

export interface Block {
  id: number;
  regions: number[];
}

export interface World {
  cells: Cell[];
  /** Высота, тип поверхности и доля суши для каждой ячейки (по номеру ячейки). */
  terrain: Terrain[];
  /** Для каждой ячейки: номер её региона. */
  regionOfCell: number[];
  regions: Region[];
  blocks: Block[];
}

export interface WorldSettings {
  /** Определяет число ячеек: 10 * frequency^2 + 2. */
  frequency: number;
  regionCount: number;
  /** 6-8 по архитектурному документу, п. 2. */
  blockCount: number;
}

// Временные значения для первых проверок. Окончательные: на прототипе.
export const DEFAULT_SETTINGS: WorldSettings = {
  frequency: 8,
  regionCount: 64,
  blockCount: 7,
};

export function createWorld(settings: WorldSettings = DEFAULT_SETTINGS): World {
  if (settings.blockCount < 6 || settings.blockCount > 8) {
    throw new Error("Блоков должно быть 6-8 (архитектурный документ, п. 2)");
  }
  const cells = buildGrid(settings.frequency);
  const regionOfCell = partition(
    cells.map((c) => c.neighbors),
    settings.regionCount,
  );

  const regionCells: number[][] = Array.from({ length: settings.regionCount }, () => []);
  const regionNeighbors: Set<number>[] = Array.from({ length: settings.regionCount }, () => new Set());
  for (const cell of cells) {
    regionCells[regionOfCell[cell.id]].push(cell.id);
    for (const w of cell.neighbors) {
      if (regionOfCell[w] !== regionOfCell[cell.id]) {
        regionNeighbors[regionOfCell[cell.id]].add(regionOfCell[w]);
      }
    }
  }
  const regionGraph = regionNeighbors.map((s) => [...s].sort((a, b) => a - b));
  const blockOfRegion = partition(regionGraph, settings.blockCount);

  const regions: Region[] = regionCells.map((cellIds, id) => ({
    id,
    cells: cellIds,
    neighbors: regionGraph[id],
    block: blockOfRegion[id],
  }));
  const blocks: Block[] = Array.from({ length: settings.blockCount }, (_, id) => ({
    id,
    regions: regions.filter((r) => r.block === id).map((r) => r.id),
  }));

  return { cells, terrain: buildTerrain(cells), regionOfCell, regions, blocks };
}
