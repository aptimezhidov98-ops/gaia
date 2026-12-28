// Значки дамб и плотин на глобусе: видны при приближении. Квадрат это береговая дамба,
// треугольник это речная плотина, красная обводка значит «пока не держит». Только отображение.
import * as THREE from "three";
import { COAST, damsOf, WORKING } from "../sim/dams.ts";
import type { Humans } from "../sim/humans.ts";
import type { World } from "../sim/world.ts";

/** Ближе этого расстояния камеры значки видны. */
const SHOW_FROM = 2.6;

function markMaterial(coast: boolean, weak: boolean): THREE.SpriteMaterial {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const g = canvas.getContext("2d")!;
  g.beginPath();
  if (coast) g.rect(10, 10, 44, 44);
  else {
    g.moveTo(32, 8);
    g.lineTo(58, 54);
    g.lineTo(6, 54);
    g.closePath();
  }
  g.fillStyle = coast ? "#4fc3ff" : "#7dffd0";
  g.fill();
  g.lineWidth = 8;
  g.strokeStyle = weak ? "#e03030" : "#06222e";
  g.stroke();
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false });
}

export class DamMarks {
  readonly group = new THREE.Group();
  private world: World;
  private humans: Humans;
  private materials = [
    markMaterial(true, false),
    markMaterial(true, true),
    markMaterial(false, false),
    markMaterial(false, true),
  ];

  constructor(world: World, humans: Humans) {
    this.world = world;
    this.humans = humans;
    this.update();
  }

  /** Расставить значки заново (после смены месяца или загрузки). */
  update(): void {
    this.group.clear();
    for (const d of damsOf(this.humans.threatState())) {
      const material = this.materials[(d.kind === COAST ? 0 : 2) + (d.state < WORKING ? 1 : 0)];
      const mark = new THREE.Sprite(material);
      const [x, y, z] = this.world.cells[d.cell].position;
      mark.position.set(x * 1.016, y * 1.016, z * 1.016);
      // Сбоку от точки города: дамба слева, плотина справа.
      mark.center.set(d.kind === COAST ? 1.4 : -0.4, 0.5);
      mark.scale.set(0.04, 0.04, 1);
      mark.onBeforeRender = (_renderer, _scene, camera) => {
        material.opacity = camera.position.length() < SHOW_FROM ? 1 : 0;
      };
      this.group.add(mark);
    }
  }
}
