// Группы животных (документ «Животный мир», п. 2-3; «План прототипа ядра», п. 6).
//
// Здесь только данные, механизмы в animals.ts. Порядок групп хранится в сохранении (численности
// идут по порядку), поэтому любое изменение списка (порядок, число групп) требует поднять
// SAVE_FORMAT_VERSION. Новые группы добавляются в конец списка.
//
// Все числа стартовые, уточняются на прототипе.

export interface AnimalGroup {
  id: string;
  /** Полное название (сведения о ячейке). */
  name: string;
  /** Короткое название для кнопки на глобусе. */
  short: string;
  /** Скорость роста: доля разрыва до целевой численности, которую группа наверстывает за год (рождаемость). */
  rate: number;
  /** Продолжительность жизни, лет: чем короче, тем быстрее численность падает при плохих условиях (смертность). */
  life: number;
  /** Распространение 0-1: как быстро группа занимает ячейку, где её не было, если она есть рядом. */
  spread: number;
  /** Способность к восстановлению 0-1: ускоряет рост после гибели. */
  recovery: number;
  /** Лучшая средняя годовая температура, °C, и ширина допуска. */
  tOpt: number;
  tWidth: number;
  /** Какая доля обычной численности остаётся под льдом или в замёрзшей воде. */
  iceShare: number;
}

/** Номера групп в списке. */
export const LARGE = 0;
export const SMALL = 1;
export const PREDATOR = 2;
export const BIRD = 3;
export const FISH = 4;
export const INSECT = 5;

export const GROUPS: AnimalGroup[] = [
  { id: "large_herbivores", name: "крупные травоядные", short: "Круп. трав.", rate: 0.12, life: 20, spread: 0.3, recovery: 0.5, tOpt: 10, tWidth: 24, iceShare: 0.05 },
  { id: "small_herbivores", name: "мелкие травоядные", short: "Мел. трав.", rate: 0.4, life: 3, spread: 0.8, recovery: 0.7, tOpt: 8, tWidth: 26, iceShare: 0.05 },
  { id: "predators", name: "хищники", short: "Хищники", rate: 0.15, life: 15, spread: 0.3, recovery: 0.4, tOpt: 8, tWidth: 26, iceShare: 0.4 },
  { id: "birds", name: "птицы", short: "Птицы", rate: 0.3, life: 8, spread: 1, recovery: 0.6, tOpt: 12, tWidth: 28, iceShare: 0.3 },
  { id: "fish", name: "рыбы", short: "Рыбы", rate: 0.35, life: 6, spread: 0.7, recovery: 0.6, tOpt: 14, tWidth: 18, iceShare: 0.15 },
  { id: "insects", name: "насекомые", short: "Насекомые", rate: 0.6, life: 1, spread: 1, recovery: 0.8, tOpt: 22, tWidth: 13, iceShare: 0.02 },
];

export const GROUP_COUNT = GROUPS.length;
