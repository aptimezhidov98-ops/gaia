// Что делают кнопки «Сохранить» и «Загрузить». Отдельно от экрана, чтобы проверять тестами.
import { calendarOf, type GameClock } from "../sim/clock.ts";
import type { Animals } from "../sim/animals.ts";
import type { Climate } from "../sim/climate.ts";
import type { Geology } from "../sim/geology.ts";
import type { Humans } from "../sim/humans.ts";
import type { Hydrology } from "../sim/hydrology.ts";
import type { LandUse } from "../sim/landUse.ts";
import type { Microbes } from "../sim/microbes.ts";
import type { Nature } from "../sim/nature.ts";
import type { Ocean } from "../sim/ocean.ts";
import type { Rng } from "../sim/random.ts";
import { captureState, loadGame, saveGame, type SaveStorage } from "../sim/save.ts";
import type { Soils } from "../sim/soils.ts";
import type { Vegetation } from "../sim/vegetation.ts";
import type { WorldSettings } from "../sim/world.ts";

/** Единственная ячейка сохранения на этом этапе. */
export const SLOT = "gaia-slot-1";

function describe(hours: number): string {
  const d = calendarOf(hours);
  return `лет с начала: ${d.year}, месяц ${d.month}, день ${d.day}`;
}

export function doSave(
  storage: SaveStorage,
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
): string {
  try {
    saveGame(
      storage,
      SLOT,
      captureState(
        seed,
        settings,
        clock,
        rng,
        climate,
        ocean,
        geology,
        hydrology,
        soils,
        vegetation,
        microbes,
        animals,
        humans,
        landUse,
        nature,
      ),
    );
  } catch {
    return "Не удалось сохранить: браузер не разрешает хранение данных для этой страницы.";
  }
  const sessionOnly = (storage as { persistent?: boolean }).persistent === false;
  return sessionOnly
    ? `Сохранено только до закрытия страницы: браузер не разрешает хранить данные (${describe(clock.elapsedHours)}).`
    : `Сохранено (${describe(clock.elapsedHours)}).`;
}

export function doLoad(
  storage: SaveStorage,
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
): { message: string; seed?: number } {
  const result = loadGame(storage, SLOT);
  if (!result.ok) return { message: result.message };
  const { data, filled } = result;
  if (JSON.stringify(data.settings) !== JSON.stringify(settings)) {
    return {
      message: "Сохранённый мир отличается от текущего: такая загрузка пока не поддерживается.",
    };
  }
  clock.setState(data.clock);
  rng.setState(data.rngState);
  climate?.restore(data.climate, data.clock.hours);
  // Геология раньше океана (как в main.ts и restoreState): ей нужна карта в начале партии, до потери суши берегов.
  geology?.restore(data.geology);
  ocean?.restore(data.ocean);
  // Почвы раньше воды: вода читает проницаемость грунта из их массива.
  soils?.restore(data.soils);
  // Вода после почв: ей нужны рельеф после календаря, климат и почвы.
  hydrology?.restore(data.hydrology);
  // Растительность после воды: ей нужны климат, вода, океан и почвы.
  vegetation?.restore(data.vegetation);
  // Микробы после растений: им нужны климат, вода, океан, почвы и растения.
  microbes?.restore(data.microbes);
  // Животные: им нужны климат, вода, океан, растения и микробы.
  animals?.restore(data.animals);
  // Люди после остальных: им нужны климат, вода и почвы; склонности в старом сохранении строятся по seed сохранения.
  humans?.restore(data.humans, data.seed);
  // Землепользование после людей и почв: в старом сохранении доли считаются заново из людей и плодородия.
  landUse?.restore(data.landUse);
  // Показатели природы последними: они читают всё остальное.
  nature?.restore(data.nature);
  // Части мира, которых нет в сохранении, игра только что построила заново: об этом надо сказать.
  const parts: [unknown, unknown][] = [
    [climate, data.climate],
    [ocean, data.ocean],
    [geology, data.geology],
    [hydrology, data.hydrology],
    [soils, data.soils],
    [vegetation, data.vegetation],
    [microbes, data.microbes],
    [animals, data.animals],
    [humans, data.humans],
    [landUse, data.landUse],
    [nature, data.nature],
  ];
  const incomplete = filled.length > 0 || parts.some(([live, saved]) => live !== undefined && saved === undefined);
  const note = incomplete ? " Внимание: сохранение неполное, недостающие поля заполнены по умолчанию." : "";
  return { message: `Загружено (${describe(data.clock.hours)}).${note}`, seed: data.seed };
}
