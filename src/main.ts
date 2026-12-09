// Точка входа веб-версии: собирает мир, часы, глобус и панель.
import { createWorld, DEFAULT_SETTINGS } from "./sim/world.ts";
import { GameClock, modeOf, type Speed } from "./sim/clock.ts";
import { Rng } from "./sim/random.ts";
import { Globe } from "./render/globe.ts";
import { createHud } from "./ui/hud.ts";
import { createBrowserStorage } from "./ui/browserStorage.ts";
import { doLoad, doSave } from "./ui/saveLoad.ts";

const SURFACE_NAMES = { sea: "море", plain: "равнина", mountains: "горы" } as const;
const INITIAL_SEED = 1;

document.getElementById("loading")?.remove();
const root = document.getElementById("app");
if (!root) throw new Error("Нет элемента #app");

const settings = DEFAULT_SETTINGS;
const world = createWorld(settings);
const clock = new GameClock();
clock.setSpeed("pause");
let seed = INITIAL_SEED;
const rng = new Rng(seed);
const storage = createBrowserStorage();

const hud = createHud(root, {
  onSpeed(speed: Speed) {
    clock.setSpeed(speed);
    hud.setSpeed(speed);
    showDate();
  },
  onSave() {
    hud.setMessage(doSave(storage, seed, settings, clock, rng));
  },
  onLoad() {
    const result = doLoad(storage, settings, clock, rng);
    if (result.seed !== undefined) {
      seed = result.seed;
      hud.setSpeed(clock.currentSpeed);
      showDate();
    }
    hud.setMessage(result.message);
  },
});

function showDate(): void {
  const d = clock.date;
  const mode = modeOf(clock.currentSpeed) === "detailed" ? "подробный" : "пакетный";
  hud.setDate(`Лет с начала: ${d.year} · месяц ${d.month} · день ${d.day} · режим: ${mode}`);
}

function showCell(cellId: number | null): void {
  if (cellId === null) {
    hud.setInfo([]);
    return;
  }
  const t = world.terrain[cellId];
  const region = world.regionOfCell[cellId];
  hud.setInfo([
    `Ячейка ${cellId} · регион ${region} · блок ${world.regions[region].block}`,
    `${SURFACE_NAMES[t.surface]} · высота ${t.height} м · суша ${Math.round(t.landShare * 100)}%`,
    `соседей: ${world.cells[cellId].neighbors.length}`,
  ]);
}

try {
  new Globe(root, world, showCell, (dt) => {
    clock.advance(dt);
    showDate();
  });
} catch {
  root.textContent = "Не удалось запустить глобус: браузер не поддерживает WebGL.";
}
hud.setSpeed("pause");
showDate();
