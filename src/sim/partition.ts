// Делит граф (ячейки или регионы) на заданное число связных групп.
// Без случайности: опорные точки берутся «как можно дальше друг от друга»,
// затем группы растут от них одновременно. Результат всегда одинаков.

function distancesFrom(adjacency: number[][], sources: number[]): number[] {
  const dist = new Array<number>(adjacency.length).fill(-1);
  const queue: number[] = [];
  for (const s of sources) {
    dist[s] = 0;
    queue.push(s);
  }
  for (let head = 0; head < queue.length; head++) {
    const v = queue[head];
    for (const w of adjacency[v]) {
      if (dist[w] === -1) {
        dist[w] = dist[v] + 1;
        queue.push(w);
      }
    }
  }
  return dist;
}

/** Возвращает для каждого узла номер его группы (0 .. count - 1). */
export function partition(adjacency: number[][], count: number): number[] {
  if (!Number.isInteger(count) || count < 1 || count > adjacency.length) {
    throw new Error("Число групп должно быть от 1 до числа узлов");
  }
  const seeds = [0];
  while (seeds.length < count) {
    const dist = distancesFrom(adjacency, seeds);
    let best = 0;
    for (let v = 1; v < dist.length; v++) {
      if (dist[v] > dist[best]) best = v;
    }
    seeds.push(best);
  }

  const group = new Array<number>(adjacency.length).fill(-1);
  const queue: number[] = [];
  seeds.forEach((s, g) => {
    group[s] = g;
    queue.push(s);
  });
  for (let head = 0; head < queue.length; head++) {
    const v = queue[head];
    for (const w of adjacency[v]) {
      if (group[w] === -1) {
        group[w] = group[v];
        queue.push(w);
      }
    }
  }
  return group;
}
