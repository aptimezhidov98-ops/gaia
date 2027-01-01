// Один порядок расчёта мира за тик. Им пользуются и игра (src/main.ts), и проверки на всём мире,
// поэтому они не могут разойтись. Порядок вызовов менять только здесь.
import { applyEvents, coolByAsh, riverBlocks, withRiverBlocks } from "./aftermath.ts";
import type { Animals } from "./animals.ts";
import { updateCities } from "./cities.ts";
import type { Climate } from "./climate.ts";
import type { Tick } from "./clock.ts";
import { damsTick, withCoastDams, withRiverDams } from "./dams.ts";
import { economyTick } from "./economy.ts";
import type { EffectsOf } from "./effects.ts";
import type { Geology } from "./geology.ts";
import type { Humans } from "./humans.ts";
import type { Hydrology } from "./hydrology.ts";
import { meltIceSheets } from "./iceSheet.ts";
import type { LandUse } from "./landUse.ts";
import type { Microbes } from "./microbes.ts";
import type { Nature } from "./nature.ts";
import type { Ocean } from "./ocean.ts";
import { outlookTick } from "./outlook.ts";
import { borderOf, relationsTick } from "./relations.ts";
import { developmentOf, researchTick } from "./research.ts";
import { societyTick } from "./society.ts";
import type { Soils } from "./soils.ts";
import type { Vegetation } from "./vegetation.ts";
import type { World } from "./world.ts";

export interface WorldParts {
  world: World;
  climate: Climate;
  ocean: Ocean;
  geology: Geology;
  hydrology: Hydrology;
  soils: Soils;
  vegetation: Vegetation;
  microbes: Microbes;
  animals: Animals;
  humans: Humans;
  landUse: LandUse;
  nature: Nature;
  effects: EffectsOf;
}

export function stepWorld(tick: Tick, parts: WorldParts, seed: number): void {
  const { world, climate, ocean, geology, hydrology, soils, vegetation, microbes, animals, humans, landUse, nature, effects } = parts;
  // Воздух этого месяца: океан и пепел недавних извержений.
  if (tick.kind === "month") coolByAsh(geology.events.recent, geology.events.month, world.cells, ocean.forcingT, climate.localForcingT);
  climate.onTick(tick);
  // Океан с учётом береговых дамб.
  withCoastDams(tick, ocean, humans.threatState(), () => ocean.onTick(tick));
  geology.onTick(tick);
  // Вода после геологии: календарь мог поменять рельеф в этот же год. Плотины держат свой запас,
  // завалы от оползней держат реки.
  const water = (): void => hydrology.onTick(tick);
  withRiverDams(tick, hydrology, humans.threatState(), () => {
    if (tick.kind === "month") withRiverBlocks(hydrology, riverBlocks(geology.events, world.cells.length), water);
    else water();
  });
  // Долгое потепление медленно съедает ледяные щиты.
  if (tick.kind === "year") meltIceSheets(hydrology, ocean, climate);
  if (tick.kind === "month") {
    applyEvents(geology.events.stepMonth((cell) => hydrology.snowOf(cell) > 0), world.cells, vegetation, climate);
  }
  // Растительность после воды: читает климат года, воду, почвы и землепользование.
  vegetation.onTick(tick);
  // Микробы после растительности: читают покров этого года и загрязнение почв.
  microbes.onTick(tick);
  // Животные после микробов: читают растения, планктон этого года и землепользование.
  animals.onTick(tick);
  // Почвы после микробов: смыв читает сток этого года, стадию покрова и долю полей, восстановление вклад микробов.
  soils.onTick(tick, hydrology);
  // Показатели природы после всех: собирают урожай и считают воду этого месяца.
  nature.onTick(tick);
  // Раз в год люди растут, убывают и переселяются, а земля меняется вслед за ними.
  // Граница блоков на этот год: от отношений зависит переселение через неё.
  const border = tick.kind === "year" ? borderOf(world, humans, seed) : undefined;
  societyTick(tick, { world, humans, nature, landUse, soils, effects, border });
  updateCities(tick, humans);
  outlookTick(tick, { world, humans, climate, soils, water: hydrology }, humans.threatState(), developmentOf(humans.threatState(), world.blocks.length));
  researchTick(tick, { world, humans, water: hydrology, soils, geology, vegetation });
  // Соседи после исследований: помощь и изменение отношений.
  relationsTick(tick, { world, humans, nature, seed }, border);
  // Дамбы после исследований: строят и чинят из доли на защиту.
  damsTick(tick, { world, humans, water: hydrology, ocean });
  economyTick(tick, { world, humans, landUse, soils, water: hydrology, geology, climate, vegetation, effects });
}
