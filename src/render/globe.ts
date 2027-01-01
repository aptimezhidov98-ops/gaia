// Глобус: рисует ячейки планеты, вращается, приближается, выбирает ячейку.
// Только отображение: ничего не считает и в расчёты не вмешивается.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { World } from "../sim/world.ts";
import type { Animals } from "../sim/animals.ts";
import type { Climate } from "../sim/climate.ts";
import type { Humans } from "../sim/humans.ts";
import type { Hydrology } from "../sim/hydrology.ts";
import type { LandUse } from "../sim/landUse.ts";
import type { Nature } from "../sim/nature.ts";
import type { Ocean } from "../sim/ocean.ts";
import type { Soils } from "../sim/soils.ts";
import type { Vegetation } from "../sim/vegetation.ts";
import { cellCorners, nearestCell, type Vec } from "./geometry.ts";
import { indicatorColor } from "./indicatorColors.ts";
import {
  animalLayerColor,
  cellColor,
  fertilityColor,
  landLayerColor,
  mix,
  peopleLayerColor,
  precipitationColor,
  SELECTED,
  stageColor,
  temperatureColor,
  waterLayerColor,
  WHITE,
  type Layer,
  type Rgb,
} from "./palette.ts";

export class Globe {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private colors: THREE.BufferAttribute;
  private ranges: { start: number; count: number }[] = [];
  private selected: number | null = null;
  private world: World;
  private climate: Climate | null;
  private ocean: Ocean | null;
  private hydrology: Hydrology | null;
  private soils: Soils | null;
  private vegetation: Vegetation | null;
  private animals: Animals | null;
  private humans: Humans | null;
  private landUse: LandUse | null;
  private nature: Nature | null;
  private layer: Layer = "map";
  /** Какая группа животных показана в слое «Животные» (номер в списке групп). */
  private animalGroup = 0;
  /** Какой показатель виден в слое «Показатели». */
  private indicator = 0;
  private container: HTMLElement;
  private onSelect: (cellId: number | null) => void;
  private onFrame: (realSeconds: number) => void;
  private lastTime = performance.now();

  constructor(
    container: HTMLElement,
    world: World,
    onSelect: (cellId: number | null) => void,
    onFrame: (realSeconds: number) => void,
    climate?: Climate,
    ocean?: Ocean,
    hydrology?: Hydrology,
    soils?: Soils,
    vegetation?: Vegetation,
    animals?: Animals,
    humans?: Humans,
    landUse?: LandUse,
    nature?: Nature,
  ) {
    this.container = container;
    this.world = world;
    this.climate = climate ?? null;
    this.ocean = ocean ?? null;
    this.hydrology = hydrology ?? null;
    this.soils = soils ?? null;
    this.vegetation = vegetation ?? null;
    this.animals = animals ?? null;
    this.humans = humans ?? null;
    this.landUse = landUse ?? null;
    this.nature = nature ?? null;
    this.onSelect = onSelect;
    this.onFrame = onFrame;

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setClearColor(0x05070d);
    container.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
    this.camera.position.set(0, 0.8, 3.2);

    // Геометрия: каждая ячейка это веер треугольников от центра к углам.
    const positions: number[] = [];
    const indices: number[] = [];
    world.cells.forEach((cell) => {
      const corners = cellCorners(world.cells, cell.id);
      const base = positions.length / 3;
      positions.push(...cell.position);
      for (const c of corners) positions.push(...c);
      for (let i = 0; i < corners.length; i++) {
        indices.push(base, base + 1 + i, base + 1 + ((i + 1) % corners.length));
      }
      this.ranges[cell.id] = { start: base, count: corners.length + 1 };
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(positions), 3));
    this.colors = new THREE.BufferAttribute(new Float32Array(positions.length), 3);
    geometry.setAttribute("color", this.colors);
    geometry.setIndex(indices);
    const material = new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.DoubleSide,
    });
    this.scene.add(new THREE.Mesh(geometry, material));
    this.recolor();

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enablePan = false;
    this.controls.enableDamping = true;
    this.controls.minDistance = 1.5;
    this.controls.maxDistance = 6;

    this.setupPicking();
    window.addEventListener("resize", () => this.resize());
    this.resize();
    requestAnimationFrame(() => this.frame());
  }

  /** Выбрать ячейку программно (или снять выбор). */
  select(cellId: number | null): void {
    this.selected = cellId;
    this.recolor();
    this.onSelect(cellId);
  }
  
  /** Повернуть глобус к ячейке и выбрать её. */
  focus(cellId: number): void {
    const [x, y, z] = this.world.cells[cellId].position;
    this.camera.position.set(x, y, z).setLength(this.camera.position.length());
    this.controls.update();
    this.select(cellId);
  }
  
  /** Переключить слой: карта, температура, осадки, вода, реки, почвы, растения, животные, люди, земля или показатели. */
  setLayer(layer: Layer): void {
    this.layer = layer;
    this.recolor();
  }

  /** Какую группу животных показывает слой «Животные» (номер в списке групп). */
  setAnimalGroup(group: number): void {
    this.animalGroup = group;
    this.recolor();
  }

  /** Какой показатель виден в слое «Показатели»: еда, вода, ресурсы или устойчивость. */
  setIndicator(indicator: number): void {
    this.indicator = indicator;
    this.recolor();
  }

  private overlays: { update(): void }[] = [];

  /** Добавить поверх глобуса значки (города): они обновляются вместе с глобусом. */
  addOverlay(overlay: { group: THREE.Object3D; update(): void }): void {
    this.overlays.push(overlay);
    this.scene.add(overlay.group);
  }

  /** Перекрасить по новому состоянию мира (после смены месяца или загрузки). */
  refresh(): void {
    this.recolor();
    for (const o of this.overlays) o.update();
  }

  private baseColor(id: number): Rgb {
    const climate = this.climate;
    if (climate && this.layer === "temperature") return temperatureColor(climate.temperature[id]);
    if (climate && this.layer === "precipitation") return precipitationColor(climate.precipitation[id]);
    if (this.ocean && this.layer === "water") {
      const water = this.ocean.waterTemperature(id);
      if (water !== null) return temperatureColor(water);
    }
    const base = cellColor(this.world.terrain[id]);
    if (this.hydrology && this.layer === "rivers" && this.world.terrain[id].landShare > 0) {
      const h = this.hydrology;
      return waterLayerColor(base, {
        river: h.isRiver(id),
        lake: h.lakeOf(id),
        ice: h.iceOf(id),
        snow: h.snowOf(id),
      });
    }
    if (this.soils && this.layer === "soil" && this.soils.kindOf(id) !== null) {
      return fertilityColor(this.soils.fertilityOf(id));
    }
    if (this.vegetation && this.layer === "vegetation" && this.vegetation.stageOf(id) >= 0) {
      return stageColor(this.vegetation.stageOf(id));
    }
    if (this.animals && this.layer === "animals") {
      return animalLayerColor(base, this.animals.populationOf(id, this.animalGroup));
    }
    if (this.humans && this.layer === "people") {
      return peopleLayerColor(base, this.humans.populationOf(id));
    }
    if (this.landUse && this.layer === "land") {
      return landLayerColor(base, this.landUse.dominantOf(id));
    }
    if (this.nature && this.layer === "indicators" && this.world.terrain[id].landShare > 0) {
      return indicatorColor(base, this.nature, this.indicator, this.world.regionOfCell[id]);
    }
    return base;
  }

  private recolor(): void {
    const { terrain, regionOfCell } = this.world;
    const sel = this.selected;
    for (let id = 0; id < terrain.length; id++) {
      let color = this.baseColor(id);
      if (sel !== null) {
        if (id === sel) color = SELECTED;
        else if (regionOfCell[id] === regionOfCell[sel]) color = mix(color, WHITE, 0.3);
      }
      const { start, count } = this.ranges[id];
      for (let v = start; v < start + count; v++) {
        this.colors.setXYZ(v, color[0], color[1], color[2]);
      }
    }
    this.colors.needsUpdate = true;
  }

  private setupPicking(): void {
    const canvas = this.renderer.domElement;
    const raycaster = new THREE.Raycaster();
    const sphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 1);
    let down: { x: number; y: number; t: number } | null = null;

    canvas.addEventListener("pointerdown", (e) => {
      down = { x: e.clientX, y: e.clientY, t: performance.now() };
    });
    canvas.addEventListener("pointerup", (e) => {
      if (!down) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      const quick = performance.now() - down.t < 500;
      down = null;
      if (moved > 6 || !quick) return; // это было вращение, а не касание
      const rect = canvas.getBoundingClientRect();
      const ndc = new THREE.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1,
      );
      raycaster.setFromCamera(ndc, this.camera);
      const hit = raycaster.ray.intersectSphere(sphere, new THREE.Vector3());
      if (!hit) {
        this.select(null);
        return;
      }
      this.select(nearestCell(this.world.cells, [hit.x, hit.y, hit.z] as Vec));
    });
  }

  private resize(): void {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private frame(): void {
    const now = performance.now();
    const dt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    this.onFrame(dt);
    // Чем ближе камера, тем медленнее вращение, чтобы можно было целиться.
    const dist = this.camera.position.length();
    this.controls.rotateSpeed = 0.2 + (0.4 * (dist - 1.5)) / 4.5;
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    requestAnimationFrame(() => this.frame());
  }
}
