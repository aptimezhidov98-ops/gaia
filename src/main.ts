// Точка входа веб-версии: собирает мир, часы, глобус и панель.
import { createWorld } from "./sim/world.ts";
import { GameClock, modeOf, type Speed } from "./sim/clock.ts";
import { Globe } from "./render/globe.ts";
import { createHud } from "./ui/hud.ts";

const SURFACE_NAMES = { sea: "море", plain: "равнина", mountains: "горы" } as const;

document.getElementById("loading")?.remove();
const root = document.getElementById("app");
if (!root) throw new Error("Нет элемента #app");

const world = createWorld();
const clock = new GameClock();
clock.setSpeed("pause");

const hud = createHud(root, (speed: Speed) => {
  clock.setSpeed(speed);
  hud.setSpeed(speed);
  showDate();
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
