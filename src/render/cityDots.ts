// Города на глобусе: светящиеся точки поверх любого слоя, у мегаполиса кольцо.
// Только отображение: берёт список городов и людей, ничего не считает для мира.
import * as THREE from "three";
import { ensureCities } from "../sim/cities.ts";
import type { Humans } from "../sim/humans.ts";
import type { World } from "../sim/world.ts";

/** Людей, при которых точка города достигает полного размера. */
const FULL_SIZE = 100000;

function dotMaterial(ring: boolean): THREE.SpriteMaterial {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const g = canvas.getContext("2d")!;
  const circle = (radius: number): void => {
    g.beginPath();
    g.arc(64, 64, radius, 0, Math.PI * 2);
  };
  // Мягкое свечение.
  const core = ring ? 24 : 34;
  const glow = g.createRadialGradient(64, 64, core * 0.6, 64, 64, core * 1.8);
  glow.addColorStop(0, "rgba(255,200,80,0.9)");
  glow.addColorStop(1, "rgba(255,200,80,0)");
  g.fillStyle = glow;
  circle(core * 1.8);
  g.fill();
  // Тёмный ободок, чтобы точка читалась и на светлых слоях.
  g.fillStyle = "#fff6c8";
  circle(core);
  g.fill();
  g.lineWidth = 6;
  g.strokeStyle = "#2a1a05";
  g.stroke();
  if (ring) {
    g.lineWidth = 14;
    circle(52);
    g.stroke();
    g.lineWidth = 7;
    g.strokeStyle = "#fff6c8";
    g.stroke();
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false });
}

export class CityDots {
  readonly group = new THREE.Group();
  private world: World;
  private humans: Humans;
  private town = dotMaterial(false);
  private mega = dotMaterial(true);

  constructor(world: World, humans: Humans) {
    this.world = world;
    this.humans = humans;
    this.update();
  }

  /** Расставить точки заново (после смены месяца или загрузки). */
  update(): void {
    const cities = ensureCities(this.humans);
    const { population } = this.humans.getState();
    this.group.clear();
    for (const cell of cities.ids) {
      const isMega = population[cell] >= cities.mega;
      const dot = new THREE.Sprite(isMega ? this.mega : this.town);
      const [x, y, z] = this.world.cells[cell].position;
      dot.position.set(x * 1.015, y * 1.015, z * 1.015);
      const size = isMega ? 0.11 : 0.045 + 0.035 * Math.min(1, population[cell] / FULL_SIZE);
      dot.scale.set(size, size, 1);
      this.group.add(dot);
    }
  }
}
