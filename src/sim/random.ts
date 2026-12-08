// Единственное место, откуда в логике мира берутся случайные числа.
// Один и тот же seed всегда даёт одну и ту же последовательность.
export class Rng {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  /** Число от 0 (включительно) до 1 (не включая). */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Целое число от 0 до max - 1. */
  int(max: number): number {
    return Math.floor(this.next() * max);
  }

  /** Для сохранения: текущее состояние генератора. */
  getState(): number {
    return this.state;
  }

  /** Для загрузки: вернуть генератор в сохранённое состояние. */
  setState(state: number): void {
    this.state = state >>> 0;
  }
}
