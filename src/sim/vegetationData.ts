// База видов растений (документ «Растительный мир», п. 2-3, 10; список видов лежит в docs/).
//
// Здесь только данные, механизмы в vegetation.ts. Новые виды добавляются в конец списка без
// переделки механизмов. Номер вида в списке хранится в сохранении (численности идут по порядку),
// поэтому любое изменение списка (порядок, число видов) требует поднять SAVE_FORMAT_VERSION.
//
// Все числа стартовые, уточняются на прототипе.

/** Жизненная форма: от неё зависит, на какой стадии покрова вид может жить. */
export type Form = "moss" | "grass" | "shrub" | "tree" | "succulent" | "aquatic";

/**
 * Где живёт вид:
 *   land: на любой суше; wet: у воды (река, озеро) или в очень влажном месте;
 *   coast: только в береговых ячейках; marine: в воде (морские травы, водоросли).
 */
export type Habitat = "land" | "wet" | "coast" | "marine";

/** Группа из документа «Растительный мир», п. 2. */
export type PlantGroup = "forest" | "grass" | "desert" | "cold" | "water";

/** Предпочтение почвы: набор весов по типам почвы. */
export type SoilClass = "fertile" | "general" | "poor" | "rocky" | "wet";

/** Веса по типам почвы в порядке SOIL_KINDS: чернозём, суглинок, глина, песок, горная. */
export const SOIL_WEIGHTS: Record<SoilClass, number[]> = {
  fertile: [1, 0.85, 0.55, 0.2, 0.3],
  general: [0.9, 0.9, 0.7, 0.5, 0.5],
  poor: [0.5, 0.7, 0.5, 1, 0.7],
  rocky: [0.3, 0.5, 0.4, 0.6, 1],
  wet: [0.7, 0.8, 1, 0.3, 0.3],
};

export interface Species {
  id: string;
  name: string;
  group: PlantGroup;
  form: Form;
  habitat: Habitat;
  /** Лучшая средняя годовая температура, °C (для морских видов: температура воды), и ширина допуска. */
  tOpt: number;
  tWidth: number;
  /** Лучшая годовая влага, мм (осадки плюс вода рек и озёр); у морских видов 0. */
  wOpt: number;
  /** Засухоустойчивость 0-1: насколько вид терпит влагу ниже лучшей. */
  drought: number;
  soil: SoilClass;
  /** Плодородие почвы (%), при котором вид растёт без ограничений. */
  fertNeed: number;
  /** Скорость роста: доля разрыва до целевой численности, которую вид наверстывает за год. */
  rate: number;
  /** Продолжительность жизни, лет: чем короче, тем быстрее численность падает при плохих условиях. */
  life: number;
  /** Распространение 0-1: как легко вид занимает соседнюю ячейку. */
  spread: number;
  /** Конкурентоспособность: вес вида при делёжке места. */
  comp: number;
  /** Способность к восстановлению 0-1: ускоряет рост после гибели. */
  recovery: number;
  /** Только морские виды: на сколько метров глубже 200 м вид ещё держится. */
  depth: number;
}

function sp(
  id: string,
  name: string,
  group: PlantGroup,
  form: Form,
  habitat: Habitat,
  tOpt: number,
  tWidth: number,
  wOpt: number,
  drought: number,
  soil: SoilClass,
  fertNeed: number,
  rate: number,
  life: number,
  spread: number,
  comp: number,
  recovery: number,
  depth = 0,
): Species {
  return { id, name, group, form, habitat, tOpt, tWidth, wOpt, drought, soil, fertNeed, rate, life, spread, comp, recovery, depth };
}

//                                             форма    среда    tOpt tW  wOpt  суш  почва    плод рост жизнь распр конк восст
export const SPECIES: Species[] = [
  // Лесная
  sp("oak", "дуб", "forest", "tree", "land", 11, 7, 900, 0.3, "fertile", 30, 0.08, 300, 0.3, 1.0, 0.5),
  sp("beech", "бук", "forest", "tree", "land", 9, 6, 1000, 0.15, "fertile", 35, 0.07, 250, 0.3, 1.1, 0.4),
  sp("birch", "берёза", "forest", "tree", "land", 4, 9, 700, 0.4, "general", 15, 0.15, 100, 0.8, 0.9, 0.9),
  sp("pine", "сосна", "forest", "tree", "land", 6, 10, 600, 0.6, "poor", 10, 0.1, 250, 0.6, 0.9, 0.6),
  sp("spruce", "ель", "forest", "tree", "land", 2, 7, 800, 0.2, "general", 20, 0.08, 300, 0.5, 1.0, 0.4),
  sp("larch", "лиственница", "forest", "tree", "land", -5, 9, 450, 0.5, "general", 10, 0.07, 400, 0.5, 1.0, 0.5),
  sp("rainforest_tree", "дерево влажного тропического леса", "forest", "tree", "land", 26, 4, 2400, 0.05, "fertile", 25, 0.1, 400, 0.4, 1.2, 0.4),
  sp("dry_tropical_tree", "дерево сухого листопадного тропического леса", "forest", "tree", "land", 25, 5, 1200, 0.6, "general", 20, 0.1, 200, 0.5, 1.0, 0.6),
  sp("holm_oak", "жестколистный средиземноморский дуб", "forest", "tree", "land", 16, 5, 650, 0.8, "general", 15, 0.06, 250, 0.3, 0.9, 0.7),
  // Травянистая
  sp("feather_grass", "ковыль", "grass", "grass", "land", 6, 10, 400, 0.8, "fertile", 25, 0.6, 15, 0.6, 1.0, 0.8),
  sp("meadow_grass", "луговые злаки", "grass", "grass", "land", 8, 9, 800, 0.3, "fertile", 30, 0.6, 10, 0.8, 1.0, 0.9),
  sp("savanna_grass", "высокие травы саванны", "grass", "grass", "land", 24, 6, 900, 0.6, "general", 15, 0.6, 8, 0.8, 1.1, 0.9),
  sp("acacia", "акация", "grass", "shrub", "land", 24, 6, 600, 0.9, "general", 10, 0.12, 100, 0.5, 1.0, 0.7),
  sp("maquis", "средиземноморский кустарник", "grass", "shrub", "land", 16, 5, 500, 0.8, "poor", 8, 0.15, 60, 0.5, 1.0, 0.8),
  // Пустынная и засушливая
  sp("wormwood", "полынь", "desert", "shrub", "land", 10, 10, 250, 0.9, "general", 5, 0.2, 30, 0.6, 1.0, 0.6),
  sp("saxaul", "саксаул", "desert", "shrub", "land", 14, 8, 150, 1.0, "poor", 3, 0.1, 60, 0.4, 1.0, 0.5),
  sp("cactus", "кактус (суккулент)", "desert", "succulent", "land", 20, 9, 200, 1.0, "poor", 3, 0.05, 150, 0.3, 0.9, 0.3),
  sp("date_palm", "финиковая пальма", "desert", "shrub", "wet", 24, 6, 150, 0.7, "general", 5, 0.1, 100, 0.3, 1.2, 0.4),
  sp("desert_grass", "жёсткие злаки пустыни", "desert", "grass", "land", 18, 12, 150, 1.0, "poor", 3, 0.4, 8, 0.8, 0.9, 0.9),
  // Холодостойкая
  sp("lichen", "лишайник (ягель)", "cold", "moss", "land", -8, 12, 300, 0.5, "rocky", 0, 0.02, 100, 0.3, 0.8, 0.2),
  sp("tundra_moss", "мох тундры", "cold", "moss", "land", -6, 12, 400, 0.3, "general", 0, 0.05, 50, 0.5, 1.0, 0.5),
  sp("dwarf_birch", "карликовая берёза", "cold", "shrub", "land", -3, 8, 400, 0.5, "general", 8, 0.1, 60, 0.5, 1.0, 0.6),
  sp("berry_shrubs", "кустарнички (брусника, голубика)", "cold", "shrub", "land", 0, 9, 600, 0.4, "poor", 5, 0.12, 40, 0.6, 0.9, 0.7),
  sp("alpine_grass", "альпийские травы", "cold", "grass", "land", -2, 9, 500, 0.5, "rocky", 5, 0.3, 15, 0.6, 1.0, 0.6),
  sp("stone_pine", "кедровый стланик", "cold", "shrub", "land", -4, 8, 500, 0.5, "rocky", 5, 0.06, 200, 0.4, 1.0, 0.4),
  // Водная и прибрежная
  sp("reed", "тростник и камыш", "water", "grass", "wet", 12, 14, 800, 0.1, "wet", 15, 0.5, 8, 0.8, 1.0, 0.9),
  sp("sphagnum", "сфагнум (болота)", "water", "moss", "wet", 2, 8, 900, 0.1, "wet", 0, 0.2, 50, 0.5, 1.0, 0.4),
  sp("mangrove", "мангровые", "water", "tree", "coast", 25, 5, 1500, 0.2, "wet", 0, 0.1, 100, 0.4, 1.5, 0.5),
  sp("seagrass", "морские травы", "water", "aquatic", "marine", 18, 10, 0, 0, "general", 0, 0.3, 20, 0.5, 1.0, 0.7, 1000),
  sp("kelp", "ламинарии", "water", "aquatic", "marine", 10, 7, 0, 0, "general", 0, 0.3, 10, 0.6, 1.0, 0.7, 1500),
];

export const SPECIES_COUNT = SPECIES.length;
