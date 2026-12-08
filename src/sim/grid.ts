// Сетка ячеек на шаре: 12 пятиугольников и остальные шестиугольники.
// Ячейка = вершина разбитого икосаэдра, соседи = вершины, соединённые ребром.
// Число ячеек = 10 * frequency^2 + 2 (frequency 7 -> 492, 8 -> 642, 10 -> 1002).

export interface Cell {
  id: number;
  /** Точка на единичной сфере: центр ячейки. */
  position: [number, number, number];
  /** Соседи (5 или 6), по возрастанию номера. */
  neighbors: number[];
}

type Vec = [number, number, number];

const PHI = (1 + Math.sqrt(5)) / 2;

const ICO_VERTICES: Vec[] = [
  [-1, PHI, 0], [1, PHI, 0], [-1, -PHI, 0], [1, -PHI, 0],
  [0, -1, PHI], [0, 1, PHI], [0, -1, -PHI], [0, 1, -PHI],
  [PHI, 0, -1], [PHI, 0, 1], [-PHI, 0, -1], [-PHI, 0, 1],
];

const ICO_FACES: [number, number, number][] = [
  [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
  [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
  [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
  [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
];

function normalize(v: Vec): Vec {
  const len = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / len, v[1] / len, v[2] / len];
}

export function cellCount(frequency: number): number {
  return 10 * frequency * frequency + 2;
}

export function buildGrid(frequency: number): Cell[] {
  if (!Number.isInteger(frequency) || frequency < 1) {
    throw new Error("frequency должна быть целым числом от 1");
  }
  const n = frequency;
  const ids = new Map<string, number>();
  const positions: Vec[] = [];
  const edges: Set<number>[] = [];

  const vertexId = (p: Vec): number => {
    const q = normalize(p);
    const key = q.map((c) => Math.round(c * 1e5)).join(",");
    let id = ids.get(key);
    if (id === undefined) {
      id = positions.length;
      ids.set(key, id);
      positions.push(q);
      edges.push(new Set());
    }
    return id;
  };

  const link = (a: number, b: number): void => {
    edges[a].add(b);
    edges[b].add(a);
  };

  for (const [fa, fb, fc] of ICO_FACES) {
    const A = ICO_VERTICES[fa];
    const B = ICO_VERTICES[fb];
    const C = ICO_VERTICES[fc];
    // Узлы треугольной сетки внутри грани: (i, j), i + j <= n.
    const rows: number[][] = [];
    for (let i = 0; i <= n; i++) {
      const row: number[] = [];
      for (let j = 0; j <= n - i; j++) {
        const k = n - i - j;
        row.push(
          vertexId([
            (A[0] * k + B[0] * i + C[0] * j) / n,
            (A[1] * k + B[1] * i + C[1] * j) / n,
            (A[2] * k + B[2] * i + C[2] * j) / n,
          ]),
        );
      }
      rows.push(row);
    }
    for (let i = 0; i <= n; i++) {
      for (let j = 0; j <= n - i; j++) {
        if (j < n - i) link(rows[i][j], rows[i][j + 1]);
        if (i < n && j <= n - i - 1) {
          link(rows[i][j], rows[i + 1][j]);
          link(rows[i + 1][j], rows[i][j + 1]);
        }
      }
    }
  }

  return positions.map((position, id) => ({
    id,
    position,
    neighbors: [...edges[id]].sort((a, b) => a - b),
  }));
}
