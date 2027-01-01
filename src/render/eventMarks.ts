// Значки недавних бед на глобусе, строка о последней беде внизу и следы в сведениях о ячейке.
// Только отображение: в расчёты не вмешивается.
import * as THREE from "three";
import { EVENT_NAMES, type EventKind, type Events, type GameEvent } from "../sim/events.ts";
import type { World } from "../sim/world.ts";

/** Сколько лет после события значок и строка остаются на экране. */
const SHOW_YEARS = 1;

const LOOK: Record<EventKind, [sign: string, color: string]> = {
  eruption: ["▲", "#e0442a"],
  quake: ["◎", "#d99a1e"],
  landslide: ["◣", "#8a5a36"],
  avalanche: ["❄", "#4a8fd0"],
};

function markMaterial([sign, color]: [string, string]): THREE.SpriteMaterial {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const g = canvas.getContext("2d")!;
  g.beginPath();
  g.arc(32, 32, 27, 0, Math.PI * 2);
  g.fillStyle = color;
  g.fill();
  g.lineWidth = 5;
  g.strokeStyle = "#ffffff";
  g.stroke();
  g.fillStyle = "#ffffff";
  g.font = "bold 34px sans-serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(sign, 32, 34);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false });
}

/** Строки о следах бед в ячейке, новые сверху. */
export function traceLines(events: Events, cell: number): string[] {
  return [...events.tracesOf(cell)]
    .reverse()
    .map((t) => `след: ${EVENT_NAMES[t.kind].toLowerCase()}, сила ${t.strength}, год ${t.year}`);
}

export class EventMarks {
  readonly group = new THREE.Group();
  private world: World;
  private events: Events;
  private line = document.createElement("button");
  private shown: GameEvent | null = null;
  private materials = {
    eruption: markMaterial(LOOK.eruption),
    quake: markMaterial(LOOK.quake),
    landslide: markMaterial(LOOK.landslide),
    avalanche: markMaterial(LOOK.avalanche),
  };

  constructor(world: World, events: Events, onTap: (cell: number) => void) {
    this.world = world;
    this.events = events;
    this.line.style.cssText =
      "display:none;width:100%;margin-bottom:6px;padding:10px 12px;border:0;border-radius:10px;" +
      "font-size:14px;text-align:left;color:#ffe35a;background:rgba(8,12,22,0.86);";
    let pressed = false;
    this.line.addEventListener("pointerdown", () => { pressed = true; });
    this.line.addEventListener("click", () => {
      if (pressed && this.shown) onTap(this.shown.cell);
      pressed = false;
    });
    document.getElementById("gaia-bottom")?.prepend(this.line);
    this.update();
  }

  /** Расставить значки заново (после смены месяца или загрузки). */
  update(): void {
    this.group.clear();
    const fresh = this.events.recent.filter((e) => this.events.year - e.year <= SHOW_YEARS);
    for (const e of fresh) {
      const mark = new THREE.Sprite(this.materials[e.kind]);
      const [x, y, z] = this.world.cells[e.cell].position;
      mark.position.set(x * 1.022, y * 1.022, z * 1.022);
      // Чем сильнее беда, тем крупнее значок.
      const size = 0.04 + 0.007 * e.strength;
      mark.scale.set(size, size, 1);
      this.group.add(mark);
    }
    this.shown = fresh.at(-1) ?? null;
    this.line.style.display = this.shown ? "block" : "none";
    if (this.shown) {
      this.line.textContent = `${EVENT_NAMES[this.shown.kind]}, сила ${this.shown.strength} · показать ›`;
    }
  }
}
