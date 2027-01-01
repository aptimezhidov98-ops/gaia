// Простая панель поверх глобуса: дата, скорость времени, слой карты, сохранение и загрузка,
// сведения о выбранной ячейке. Только интерфейс: логики мира здесь нет.
import type { Speed } from "../sim/clock.ts";
import { GROUPS } from "../sim/animalsData.ts";
import { INDICATOR_NAMES } from "../render/indicatorColors.ts";
import type { Layer } from "../render/palette.ts";

const SPEED_LABELS: [Speed, string][] = [
  ["pause", "Пауза"],
  ["normal", "Обычная"],
  ["slow", "Ускор. 1"],
  ["medium", "Ускор. 2"],
  ["fast", "Ускор. 3"],
];

const LAYER_LABELS: [Layer, string][] = [
  ["map", "Карта"],
  ["temperature", "Темп."],
  ["precipitation", "Осадки"],
  ["water", "Вода"],
  ["rivers", "Реки"],
  ["soil", "Почвы"],
  ["vegetation", "Растения"],
  ["animals", "Животные"],
  ["people", "Люди"],
  ["land", "Земля"],
  ["indicators", "Показатели"],
];

export interface HudHandlers {
  onSpeed(speed: Speed): void;
  onLayer(layer: Layer): void;
  /** Игрок выбрал группу животных в слое «Животные» (номер в списке групп). */
  onAnimalGroup(group: number): void;
  /** Игрок выбрал показатель в слое «Показатели». */
  onIndicator(indicator: number): void;
  onSave(): void;
  onLoad(): void;
  onCloseInfo(): void;
}

export interface Hud {
  setDate(text: string): void;
  setSpeed(speed: Speed): void;
  setLayer(layer: Layer): void;
  setAnimalGroup(group: number): void;
  setIndicator(indicator: number): void;
  setInfo(lines: string[]): void;
  /** Короткое сообщение игроку, само исчезает через несколько секунд. */
  setMessage(text: string): void;
}

const BUTTON_CSS =
  "flex:1;padding:12px 4px;border:0;border-radius:10px;font-size:14px;color:#e8eef7;background:rgba(8,12,22,0.78);";

function el(tag: string, css: string, parent: HTMLElement): HTMLElement {
  const node = document.createElement(tag);
  node.style.cssText = css;
  parent.appendChild(node);
  return node;
}

export function createHud(root: HTMLElement, handlers: HudHandlers): Hud {
  const panel = "background:rgba(8,12,22,0.78);border-radius:10px;padding:8px 12px;";

  const top = el("div", `position:absolute;top:8px;left:8px;right:8px;pointer-events:none;${panel}font-size:15px;`, root);
  const dateLine = el("div", "", top);
  const messageLine = el("div", "margin-top:4px;color:#ffe35a;", top);
  messageLine.style.display = "none";

  const bottom = el("div", "position:absolute;left:8px;right:8px;bottom:8px;", root);
  bottom.id = "gaia-bottom";
  const info = el("div", `${panel}font-size:14px;line-height:1.4;margin-bottom:6px;max-height:28vh;overflow-y:auto;`, bottom);
  info.style.display = "none";
  const close = el("button", BUTTON_CSS + "position:sticky;top:0;display:block;width:100%;padding:8px;margin-bottom:4px;background:#2f6fb0;", info);
  close.textContent = "✕ Закрыть";
  let closePressed = false;
  close.addEventListener("pointerdown", () => { closePressed = true; });
  close.addEventListener("click", () => {
    if (closePressed) handlers.onCloseInfo();
    closePressed = false;
  });
  // Выбор группы животных: виден только в слое «Животные».
  const groupBar = el("div", "display:none;flex-wrap:wrap;gap:6px;margin-bottom:6px;", bottom);
  const groupButtons: HTMLElement[] = [];
  GROUPS.forEach((group, index) => {
    const b = el("button", BUTTON_CSS + "font-size:12px;min-width:30%;", groupBar);
    b.textContent = group.short;
    b.addEventListener("click", () => handlers.onAnimalGroup(index));
    groupButtons.push(b);
  });

  // Выбор показателя: виден только в слое «Показатели».
  const indicatorBar = el("div", "display:none;flex-wrap:wrap;gap:6px;margin-bottom:6px;", bottom);
  const indicatorButtons: HTMLElement[] = [];
  INDICATOR_NAMES.forEach((name, index) => {
    const b = el("button", BUTTON_CSS + "font-size:12px;min-width:40%;", indicatorBar);
    b.textContent = name;
    b.addEventListener("click", () => handlers.onIndicator(index));
    indicatorButtons.push(b);
  });

  // Одиннадцать кнопок слоёв идут в три ряда, до четырёх в ряду.
  const layerBar = el("div", "display:flex;flex-wrap:wrap;gap:6px;margin-bottom:6px;", bottom);
  const layerButtons = new Map<Layer, HTMLElement>();
  for (const [layer, label] of LAYER_LABELS) {
    const b = el("button", BUTTON_CSS + "font-size:11px;min-width:calc(25% - 6px);", layerBar);
    b.textContent = label;
    b.addEventListener("click", () => handlers.onLayer(layer));
    layerButtons.set(layer, b);
  }

  const actions = el("div", "display:flex;gap:6px;margin-bottom:6px;", bottom);
  const save = el("button", BUTTON_CSS, actions);
  save.textContent = "Сохранить";
  save.addEventListener("click", () => handlers.onSave());
  const load = el("button", BUTTON_CSS, actions);
  load.textContent = "Загрузить";
  load.addEventListener("click", () => handlers.onLoad());

  const bar = el("div", "display:flex;gap:6px;", bottom);
  const buttons = new Map<Speed, HTMLElement>();
  for (const [speed, label] of SPEED_LABELS) {
    const b = el("button", BUTTON_CSS, bar);
    b.textContent = label;
    b.addEventListener("click", () => handlers.onSpeed(speed));
    buttons.set(speed, b);
  }

  let messageTimer: number | undefined;

  return {
    setDate(text) {
      dateLine.textContent = text;
    },
    setSpeed(speed) {
      for (const [s, b] of buttons) {
        b.style.background = s === speed ? "#2f6fb0" : "rgba(8,12,22,0.78)";
      }
    },
    setLayer(layer) {
      for (const [l, b] of layerButtons) {
        b.style.background = l === layer ? "#2f6fb0" : "rgba(8,12,22,0.78)";
      }
      groupBar.style.display = layer === "animals" ? "flex" : "none";
      indicatorBar.style.display = layer === "indicators" ? "flex" : "none";
    },
    setAnimalGroup(group) {
      groupButtons.forEach((b, index) => {
        b.style.background = index === group ? "#2f6fb0" : "rgba(8,12,22,0.78)";
      });
    },
    setIndicator(indicator) {
      indicatorButtons.forEach((b, index) => {
        b.style.background = index === indicator ? "#2f6fb0" : "rgba(8,12,22,0.78)";
      });
    },
    setInfo(lines) {
      info.style.display = lines.length ? "block" : "none";
      info.replaceChildren(
                close,
        ...lines.map((line) => {
          const d = document.createElement("div");
          d.textContent = line;
          return d;
        }),
      );
    },
    setMessage(text) {
      messageLine.textContent = text;
      messageLine.style.display = "block";
      window.clearTimeout(messageTimer);
      messageTimer = window.setTimeout(() => {
        messageLine.style.display = "none";
      }, 5000);
    },
  };
}
