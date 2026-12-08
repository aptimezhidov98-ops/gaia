// Простая панель поверх глобуса: дата, скорость времени, сведения о выбранной ячейке.
// Только интерфейс: логики мира здесь нет.
import type { Speed } from "../sim/clock.ts";

const SPEED_LABELS: [Speed, string][] = [
  ["pause", "Пауза"],
  ["normal", "Обычная"],
  ["slow", "Ускор. 1"],
  ["medium", "Ускор. 2"],
  ["fast", "Ускор. 3"],
];

export interface Hud {
  setDate(text: string): void;
  setSpeed(speed: Speed): void;
  setInfo(lines: string[]): void;
}

function el(tag: string, css: string, parent: HTMLElement): HTMLElement {
  const node = document.createElement(tag);
  node.style.cssText = css;
  parent.appendChild(node);
  return node;
}

export function createHud(root: HTMLElement, onSpeed: (speed: Speed) => void): Hud {
  const panel = "background:rgba(8,12,22,0.78);border-radius:10px;padding:8px 12px;";

  const top = el("div", `position:absolute;top:8px;left:8px;right:8px;pointer-events:none;${panel}font-size:15px;`, root);
  const dateLine = el("div", "", top);

  const bottom = el("div", "position:absolute;left:8px;right:8px;bottom:8px;", root);
  const info = el("div", `${panel}font-size:14px;line-height:1.4;margin-bottom:6px;`, bottom);
  info.style.display = "none";
  const bar = el("div", "display:flex;gap:6px;", bottom);

  const buttons = new Map<Speed, HTMLElement>();
  for (const [speed, label] of SPEED_LABELS) {
    const b = el(
      "button",
      "flex:1;padding:12px 4px;border:0;border-radius:10px;font-size:14px;color:#e8eef7;background:rgba(8,12,22,0.78);",
      bar,
    );
    b.textContent = label;
    b.addEventListener("click", () => onSpeed(speed));
    buttons.set(speed, b);
  }

  return {
    setDate(text) {
      dateLine.textContent = text;
    },
    setSpeed(speed) {
      for (const [s, b] of buttons) {
        b.style.background = s === speed ? "#2f6fb0" : "rgba(8,12,22,0.78)";
      }
    },
    setInfo(lines) {
      info.style.display = lines.length ? "block" : "none";
      info.replaceChildren(
        ...lines.map((line) => {
          const d = document.createElement("div");
          d.textContent = line;
          return d;
        }),
      );
    },
  };
}
