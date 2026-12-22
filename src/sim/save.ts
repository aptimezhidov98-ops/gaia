// Сохранение и загрузка (архитектурный документ, п. 10).
// Сохраняется только то, что нельзя восстановить само: настройки мира, часы,
// скорость и состояние генератора случайных чисел. Сам мир (сетка, карта)
// строится заново по настройкам и всегда получается одинаковым.
// Работа с реальным хранилищем браузера подключается позже через интерфейс SaveStorage.

import { cellCount } from "./grid.ts";
import { GameClock, type ClockState, type Speed } from "./clock.ts";
import { Rng } from "./random.ts";
import { Animals, validateAnimalsState, type AnimalsState } from "./animals.ts";
import { Climate, validateClimateState, type ClimateState } from "./climate.ts";
import { Geology, validateGeologyState, type GeologyState } from "./geology.ts";
import { Humans, validateHumansState, type HumansState } from "./humans.ts";
import { Hydrology, validateHydrologyState, type HydrologyState } from "./hydrology.ts";
import { LandUse, validateLandUseState, type LandUseState } from "./landUse.ts";
import { Microbes, validateMicrobesState, type MicrobesState } from "./microbes.ts";
import { Nature, validateNatureState, type NatureState } from "./nature.ts";
import { Ocean, validateOceanState, type OceanState } from "./ocean.ts";
import { Soils, validateSoilsState, type SoilsState } from "./soils.ts";
import { Vegetation, validateVegetationState, type VegetationState } from "./vegetation.ts";
import { createWorld, DEFAULT_SETTINGS, type World, type WorldSettings } from "./world.ts";

/** Номер версии формата. Растёт, когда формат сохранения меняется. */
export const SAVE_FORMAT_VERSION = 13;
/** Самая старая версия, которую ещё можно обновить. Старее: игра предупреждает и не открывает. */
export const MIN_SUPPORTED_VERSION = 1;

export interface SaveData {
  version: number;
  /** Начальное число случайности партии. */
  seed: number;
  settings: WorldSettings;
  clock: ClockState;
  /** Текущее состояние генератора случайных чисел. */
  rngState: number;
  /** Состояние климата. Нет в сохранениях версии 1: тогда климат строится заново по зонам. */
  climate?: ClimateState;
  /** Состояние океана. Нет в сохранениях версий 1 и 2: тогда океан строится заново (вода по воздуху, течения в норме). */
  ocean?: OceanState;
  /** Состояние геологии. Нет в сохранениях версий 1-3: тогда геология строится заново (накопители и запас недр как в начале партии). */
  geology?: GeologyState;
  /** Состояние воды. Нет в сохранениях версий 1-4: тогда вода строится заново прогоном нормального климата. */
  hydrology?: HydrologyState;
  /** Состояние почв. Нет в сохранениях версий 1-5: тогда почвы строятся заново (тип по климату, плодородие 90% потолка). */
  soils?: SoilsState;
  /** Состояние растительности. Нет в сохранениях версий 1-6: тогда растительность строится заново (стадии и виды по условиям). */
  vegetation?: VegetationState;
  /** Состояние микробов. Нет в сохранениях версий 1-7: тогда микробы строятся заново (числа равны целям по условиям). */
  microbes?: MicrobesState;
  /** Состояние животных. Нет в сохранениях версий 1-8: тогда животные строятся заново (численности по условиям, затем прогон). */
  animals?: AnimalsState;
  /** Люди и блоки человечества. Нет в сохранениях версий 1-10: тогда строятся заново (люди по условиям, склонности по карте и seed). */
  humans?: HumansState;
  /** Землепользование. Нет в сохранениях версий 1-11: тогда доли считаются заново из людей и плодородия почв. */
  landUse?: LandUseState;
  /** Показатели природы (запас еды и средние). Нет в сохранениях версий 1-12: тогда считаются заново из природы и людей. */
  nature?: NatureState;
}

export type LoadResult =
  | { ok: true; data: SaveData; filled: string[] }
  | { ok: false; reason: "invalid" | "too_old" | "too_new" | "empty"; message: string };

const SPEEDS: Speed[] = ["pause", "normal", "slow", "medium", "fast"];

const DEFAULT_SEED = 1;
const DEFAULT_CLOCK: ClockState = { hours: 0, speed: "pause" };

function isInt(x: unknown, min = -Infinity, max = Infinity): x is number {
  return typeof x === "number" && Number.isInteger(x) && x >= min && x <= max;
}

function isObject(x: unknown): x is Record<string, unknown> {
  return typeof x === "object" && x !== null && !Array.isArray(x);
}

const invalid = (message: string): LoadResult => ({ ok: false, reason: "invalid", message });

/** Собирает сохранение из живых объектов. */
export function captureState(
  seed: number,
  settings: WorldSettings,
  clock: GameClock,
  rng: Rng,
  climate?: Climate,
  ocean?: Ocean,
  geology?: Geology,
  hydrology?: Hydrology,
  soils?: Soils,
  vegetation?: Vegetation,
  microbes?: Microbes,
  animals?: Animals,
  humans?: Humans,
  landUse?: LandUse,
  nature?: Nature,
): SaveData {
  return {
    version: SAVE_FORMAT_VERSION,
    seed,
    settings: { ...settings },
    clock: clock.getState(),
    rngState: rng.getState(),
    ...(climate ? { climate: climate.getState() } : {}),
    ...(ocean ? { ocean: ocean.getState() } : {}),
    ...(geology ? { geology: geology.getState() } : {}),
    ...(hydrology ? { hydrology: hydrology.getState() } : {}),
    ...(soils ? { soils: soils.getState() } : {}),
    ...(vegetation ? { vegetation: vegetation.getState() } : {}),
    ...(microbes ? { microbes: microbes.getState() } : {}),
    ...(animals ? { animals: animals.getState() } : {}),
    ...(humans ? { humans: humans.getState() } : {}),
    ...(landUse ? { landUse: landUse.getState() } : {}),
    ...(nature ? { nature: nature.getState() } : {}),
  };
}

/** Поднимает мир, часы и генератор из сохранения. */
export function restoreState(data: SaveData): {
  world: World;
  clock: GameClock;
  rng: Rng;
  climate: Climate;
  ocean: Ocean;
  geology: Geology;
  soils: Soils;
  hydrology: Hydrology;
  vegetation: Vegetation;
  microbes: Microbes;
  animals: Animals;
  humans: Humans;
  landUse: LandUse;
  nature: Nature;
} {
  const clock = new GameClock();
  clock.setState(data.clock);
  const rng = new Rng(data.seed);
  rng.setState(data.rngState);
  const world = createWorld(data.settings);
  const climate = new Climate(world, data.climate, data.clock.hours);
  // Геология строится раньше океана: ей нужна карта в начале партии, до потери суши берегов.
  const geology = new Geology(world, data.geology);
  const ocean = new Ocean(world, climate, data.ocean);
  // Почвы после климата и океана: тип читает климат. Вода берёт у почв проницаемость грунта.
  const soils = new Soils(world, climate, data.soils);
  // Вода строится после почв: ей нужны рельеф после календаря, климат и проницаемость грунта.
  const hydrology = new Hydrology(world, climate, ocean, data.hydrology, soils.permeability);
  // Растительность после воды: ей нужны климат, вода, океан и почвы. Почвы читают у неё защиту от смыва.
  const vegetation = new Vegetation(world, climate, hydrology, ocean, soils, data.vegetation);
  soils.setCoverSource(vegetation);
  // Микробы после растений: им нужны климат, вода, океан, почвы и растения. Почвы читают у них вклад в плодородие.
  const microbes = new Microbes(world, climate, hydrology, ocean, soils, vegetation, data.microbes);
  soils.setFertilitySource(microbes);
  // Животные: им нужны климат, вода, океан, растения и планктон микробов.
  const animals = new Animals(world, climate, hydrology, ocean, vegetation, microbes, data.animals);
  // Люди: им нужны климат, вода и почвы. Склонности блоков в старом сохранении строятся по seed партии.
  const humans = new Humans(world, data.seed, climate, hydrology, soils, data.humans);
  // Землепользование после людей: ему нужны люди и плодородие почв. Связи с растениями, животными и почвами
  // (setLandUse, setFieldSource) подключает main.ts.
  const landUse = new LandUse(world, humans, soils, data.landUse);
  // Показатели природы последними: они читают всё остальное.
  const nature = new Nature(
    { world, climate, water: hydrology, soils, vegetation, animals, geology, humans, landUse },
    data.nature,
  );
  return { world, clock, rng, climate, ocean, geology, soils, hydrology, vegetation, microbes, animals, humans, landUse, nature };
}

export function serializeSave(data: SaveData): string {
  return JSON.stringify(data);
}

/**
 * Читает сохранение. Недостающие поля заполняются значениями по умолчанию
 * (список заполненных возвращается), слишком старое или слишком новое не открывается молча.
 */
export function parseSave(text: string): LoadResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return invalid("Файл сохранения повреждён и не может быть прочитан.");
  }
  if (!isObject(raw) || !isInt(raw.version, 0)) {
    return invalid("Это не похоже на сохранение GAIA: нет номера версии.");
  }
  if (raw.version > SAVE_FORMAT_VERSION) {
    return {
      ok: false,
      reason: "too_new",
      message: "Сохранение сделано в более новой версии игры. Обновите игру, чтобы открыть его.",
    };
  }
  if (raw.version < MIN_SUPPORTED_VERSION) {
    return {
      ok: false,
      reason: "too_old",
      message: "Сохранение слишком старое: обновить его нельзя, поэтому игра его не открывает.",
    };
  }

  const filled: string[] = [];

  // seed
  let seed = DEFAULT_SEED;
  if (raw.seed === undefined) filled.push("seed");
  else if (isInt(raw.seed, 0, 4294967295)) seed = raw.seed;
  else return invalid("В сохранении неверное начальное число случайности.");

  // настройки мира
  const rawSettings = raw.settings === undefined ? {} : raw.settings;
  if (!isObject(rawSettings)) return invalid("В сохранении неверные настройки мира.");
  const settings: WorldSettings = { ...DEFAULT_SETTINGS };
  for (const key of ["frequency", "regionCount", "blockCount"] as const) {
    const value = rawSettings[key];
    if (value === undefined) filled.push(`settings.${key}`);
    else if (isInt(value, 1)) settings[key] = value;
    else return invalid(`В сохранении неверное значение «${key}».`);
  }
  if (
    settings.blockCount < 6 ||
    settings.blockCount > 8 ||
    settings.regionCount > cellCount(settings.frequency)
  ) {
    return invalid("В сохранении недопустимые настройки мира.");
  }

  // часы
  const rawClock = raw.clock === undefined ? {} : raw.clock;
  if (!isObject(rawClock)) return invalid("В сохранении неверные игровые часы.");
  const clock: ClockState = { ...DEFAULT_CLOCK };
  if (rawClock.hours === undefined) filled.push("clock.hours");
  else if (isInt(rawClock.hours, 0)) clock.hours = rawClock.hours;
  else return invalid("В сохранении неверное игровое время.");
  if (rawClock.speed === undefined) filled.push("clock.speed");
  else if (typeof rawClock.speed === "string" && SPEEDS.includes(rawClock.speed as Speed)) {
    clock.speed = rawClock.speed as Speed;
  } else return invalid("В сохранении неверная скорость времени.");

  // генератор случайных чисел
  let rngState = new Rng(seed).getState();
  if (raw.rngState === undefined) filled.push("rngState");
  else if (isInt(raw.rngState, 0, 4294967295)) rngState = raw.rngState;
  else return invalid("В сохранении неверное состояние генератора случайных чисел.");

  // климат
  let climate: ClimateState | undefined;
  if (raw.climate === undefined) {
    if (raw.version < 2) filled.push("climate");
  } else {
    const checked = validateClimateState(raw.climate, cellCount(settings.frequency));
    if (!checked) return invalid("В сохранении неверное состояние климата.");
    climate = checked;
  }

  // океан
  let ocean: OceanState | undefined;
  if (raw.ocean === undefined) {
    if (raw.version < 3) filled.push("ocean");
  } else {
    const checked = validateOceanState(raw.ocean, cellCount(settings.frequency));
    if (!checked) return invalid("В сохранении неверное состояние океана.");
    ocean = checked;
  }

  // геология
  let geology: GeologyState | undefined;
  if (raw.geology === undefined) {
    if (raw.version < 4) filled.push("geology");
  } else {
    const checked = validateGeologyState(raw.geology, cellCount(settings.frequency));
    if (!checked) return invalid("В сохранении неверное состояние геологии.");
    geology = checked;
  }

  // вода
  let hydrology: HydrologyState | undefined;
  if (raw.hydrology === undefined) {
    if (raw.version < 5) filled.push("hydrology");
  } else {
    const checked = validateHydrologyState(raw.hydrology, cellCount(settings.frequency));
    if (!checked) return invalid("В сохранении неверное состояние воды.");
    hydrology = checked;
  }

  // почвы
  let soils: SoilsState | undefined;
  if (raw.soils === undefined) {
    if (raw.version < 6) filled.push("soils");
  } else {
    const checked = validateSoilsState(raw.soils, cellCount(settings.frequency));
    if (!checked) return invalid("В сохранении неверное состояние почв.");
    soils = checked;
  }

  // растительность
  let vegetation: VegetationState | undefined;
  if (raw.vegetation === undefined) {
    if (raw.version < 7) filled.push("vegetation");
  } else {
    const checked = validateVegetationState(raw.vegetation, cellCount(settings.frequency));
    if (!checked) return invalid("В сохранении неверное состояние растительности.");
    vegetation = checked;
  }

  // микробы
  let microbes: MicrobesState | undefined;
  if (raw.microbes === undefined) {
    if (raw.version < 8) filled.push("microbes");
  } else {
    const checked = validateMicrobesState(raw.microbes, cellCount(settings.frequency));
    if (!checked) return invalid("В сохранении неверное состояние микробов.");
    microbes = checked;
  }

  // животные
  let animals: AnimalsState | undefined;
  if (raw.animals === undefined) {
    if (raw.version < 9) filled.push("animals");
  } else {
    const checked = validateAnimalsState(raw.animals, cellCount(settings.frequency));
    if (!checked) return invalid("В сохранении неверное состояние животных.");
    animals = checked;
  }

  // люди и блоки человечества
  let humans: HumansState | undefined;
  if (raw.humans === undefined) {
    if (raw.version < 11) filled.push("humans");
  } else {
    const checked = validateHumansState(raw.humans, cellCount(settings.frequency), settings.blockCount);
    if (!checked) return invalid("В сохранении неверное состояние человечества.");
    humans = checked;
  }

  // землепользование
  let landUse: LandUseState | undefined;
  if (raw.landUse === undefined) {
    if (raw.version < 12) filled.push("landUse");
  } else {
    const checked = validateLandUseState(raw.landUse, cellCount(settings.frequency));
    if (!checked) return invalid("В сохранении неверное состояние землепользования.");
    landUse = checked;
  }

  // показатели природы: в старых сохранениях их нет, они выводятся из природы и людей, предупреждать не о чем
  let nature: NatureState | undefined;
  if (raw.nature !== undefined) {
    const checked = validateNatureState(raw.nature, settings.regionCount);
    if (!checked) return invalid("В сохранении неверные показатели природы.");
    nature = checked;
  }

  return {
    ok: true,
    data: {
      version: SAVE_FORMAT_VERSION,
      seed,
      settings,
      clock,
      rngState,
      ...(climate ? { climate } : {}),
      ...(ocean ? { ocean } : {}),
      ...(geology ? { geology } : {}),
      ...(hydrology ? { hydrology } : {}),
      ...(soils ? { soils } : {}),
      ...(vegetation ? { vegetation } : {}),
      ...(microbes ? { microbes } : {}),
      ...(animals ? { animals } : {}),
      ...(humans ? { humans } : {}),
      ...(landUse ? { landUse } : {}),
      ...(nature ? { nature } : {}),
    },
    filled,
  };
}

/** Простое хранилище «ключ: текст». В браузере его заменит обёртка над localStorage. */
export interface SaveStorage {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

export class MemoryStorage implements SaveStorage {
  private items = new Map<string, string>();
  get(key: string): string | null {
    return this.items.get(key) ?? null;
  }
  set(key: string, value: string): void {
    this.items.set(key, value);
  }
}

export function saveGame(storage: SaveStorage, slot: string, data: SaveData): void {
  storage.set(slot, serializeSave(data));
}

export function loadGame(storage: SaveStorage, slot: string): LoadResult {
  const text = storage.get(slot);
  if (text === null) {
    return { ok: false, reason: "empty", message: "В этой ячейке сохранения ничего нет." };
  }
  return parseSave(text);
}
