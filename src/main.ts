// Точка входа веб-версии: собирает мир, часы, климат, глобус и панель.
import { createWorld, DEFAULT_SETTINGS } from "./sim/world.ts";
import { economyTick } from "./sim/economy.ts";
import { effectsOf } from "./sim/effects.ts";
import { damLines, damsTick, withCoastDams, withRiverDams } from "./sim/dams.ts";
import { DamMarks } from "./render/damMarks.ts";
import { borderOf, relationsLine, relationsTick } from "./sim/relations.ts";
import { GameClock, modeOf, type Speed } from "./sim/clock.ts";
import { Animals } from "./sim/animals.ts";
import { GROUPS, GROUP_COUNT } from "./sim/animalsData.ts";
import { Climate } from "./sim/climate.ts";
import { Geology, zoneName } from "./sim/geology.ts";
import { Humans } from "./sim/humans.ts";
import { Hydrology } from "./sim/hydrology.ts";
import { CATEGORY_COUNT, CATEGORY_NAMES, LandUse } from "./sim/landUse.ts";
import { Microbes } from "./sim/microbes.ts";
import { Nature } from "./sim/nature.ts";
import { Ocean } from "./sim/ocean.ts";
import { Rng } from "./sim/random.ts";
import { Soils, soilName } from "./sim/soils.ts";
import { societyTick } from "./sim/society.ts";
import { Vegetation } from "./sim/vegetation.ts";
import { Globe } from "./render/globe.ts";
import { CityDots } from "./render/cityDots.ts";
import { cityLabel, updateCities } from "./sim/cities.ts";
import type { Layer } from "./render/palette.ts";
import { developmentOf, researchLine, researchTick } from "./sim/research.ts";
import { outlookTick } from "./sim/outlook.ts";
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
const climate = new Climate(world);
// Геология строится раньше океана: ей нужна карта в начале партии, до потери суши берегов.
const geology = new Geology(world);
const ocean = new Ocean(world, climate);
// Почвы строятся после климата: тип почвы зависит от климата. Вода берёт у них проницаемость грунта.
const soils = new Soils(world, climate);
// Вода строится после почв: ей нужны климат, рельеф и почвы, а растаявший лёд она отдаёт океану.
const hydrology = new Hydrology(world, climate, ocean, undefined, soils.permeability);
// Растительность после воды: ей нужны климат, вода, океан и почвы. Почвы читают у неё защиту от смыва.
const vegetation = new Vegetation(world, climate, hydrology, ocean, soils);
soils.setCoverSource(vegetation);
// Микробы после растений: им нужны климат, вода, океан, почвы и растения. Почвы читают у них вклад в плодородие.
const microbes = new Microbes(world, climate, hydrology, ocean, soils, vegetation);
soils.setFertilitySource(microbes);
// Животные: им нужны климат, вода, океан, растения и планктон микробов.
const animals = new Animals(world, climate, hydrology, ocean, vegetation, microbes);
// Люди: им нужны климат, вода и почвы.
const humans = new Humans(world, INITIAL_SEED, climate, hydrology, soils);
// Землепользование: ему нужны люди и плодородие почв. Растения, животные и почвы читают его
// и подстраиваются под него постепенно, с первых лет партии.
const landUse = new LandUse(world, humans, soils);
vegetation.setLandUse(landUse);
animals.setLandUse(landUse);
soils.setFieldSource(landUse);
// Действие технологий блока на природу и людей.
const effects = (block: number) => effectsOf(humans.threatState(), block);
// Показатели природы для людей последними: они только читают всё остальное.
const nature = new Nature({ world, climate, water: hydrology, soils, vegetation, animals, geology, humans, landUse, effects });
let seed = INITIAL_SEED;
const rng = new Rng(seed);
const storage = createBrowserStorage();
let globe: Globe | null = null;
let selectedCell: number | null = null;
/** Какая группа животных показана в слое «Животные». */
let animalGroup = 0;
/** Какой показатель виден в слое «Показатели». */
let indicator = 0;

const hud = createHud(root, {
  onSpeed(speed: Speed) {
    clock.setSpeed(speed);
    hud.setSpeed(speed);
    showDate();
  },
  onLayer(layer: Layer) {
    globe?.setLayer(layer);
    hud.setLayer(layer);
  },
  onAnimalGroup(group: number) {
    animalGroup = group;
    globe?.setAnimalGroup(group);
    hud.setAnimalGroup(group);
  },
  onIndicator(value: number) {
    indicator = value;
    globe?.setIndicator(value);
    hud.setIndicator(value);
  },
  onSave() {
    hud.setMessage(
      doSave(
        storage,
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
  },
  onLoad() {
    const result = doLoad(
      storage,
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
    );
    if (result.seed !== undefined) {
      seed = result.seed;
      hud.setSpeed(clock.currentSpeed);
      showDate();
      globe?.refresh();
      showCell(selectedCell);
    }
    hud.setMessage(result.message);
  },
});

function showDate(): void {
  const d = clock.date;
  const mode = modeOf(clock.currentSpeed) === "detailed" ? "подробный" : "пакетный";
  hud.setDate(`Лет с начала: ${d.year} · месяц ${d.month} · день ${d.day} · режим: ${mode}`);
}

/** Строка о растительности ячейки: стадия покрова, общая численность и главные виды. */
function vegetationLine(cellId: number): string {
  const top = vegetation
    .topSpecies(cellId, 3)
    .map((s) => `${s.species.name} ${Math.round(s.amount)}`)
    .join(", ");
  return `покров: ${vegetation.stageName(cellId)} · растений ${Math.round(vegetation.totalOf(cellId))}${top ? ` · ${top}` : ""}`;
}

/** Строка о микробах ячейки: разложение и вклад в плодородие на суше, планктон в воде. */
function microbesLine(cellId: number, land: boolean, wet: boolean): string {
  const parts: string[] = [];
  if (land) {
    parts.push(
      `разложение ${Math.round(microbes.decompositionOf(cellId))} · вклад в плодородие ${Math.round(microbes.fertilityContributionOf(cellId))}`,
    );
  }
  if (wet) parts.push(`планктон ${Math.round(microbes.planktonOf(cellId))}`);
  return `микробы: ${parts.join(" · ")}`;
}

/** Строка о животных ячейки: группы, которых там не меньше единицы. */
function animalsLine(cellId: number): string {
  const parts: string[] = [];
  for (let g = 0; g < GROUP_COUNT; g++) {
    const amount = animals.populationOf(cellId, g);
    if (amount >= 1) parts.push(`${GROUPS[g].name} ${Math.round(amount)}`);
  }
  return `животные: ${parts.length ? parts.join(" · ") : "нет"}`;
}

const fmt = (n: number): string => Math.round(n).toLocaleString("ru-RU");

/** Строка о людях ячейки и о блоке, которому она принадлежит: сколько людей и к чему тянется блок. */
function humansLine(cellId: number): string {
  const block = world.regions[world.regionOfCell[cellId]].block;
  return `люди: ${fmt(humans.populationOf(cellId))}${cityLabel(humans, cellId)} · блок ${block}: ${fmt(humans.blockPopulationOf(block))}, тянется к: ${humans.leaningNameOf(block)}`;
}

/** Строка о земле ячейки: доли категорий, которых не меньше процента. */
function landUseLine(cellId: number): string {
  const parts: string[] = [];
  for (let c = 0; c < CATEGORY_COUNT; c++) {
    const share = Math.round(landUse.shareOf(cellId, c) * 100);
    if (share >= 1) parts.push(`${CATEGORY_NAMES[c]} ${share}%`);
  }
  return `земля: ${parts.join(" · ")}`;
}

/** Строки о показателях региона: еда и вода (если есть люди), ресурсы и устойчивость. */
function natureLines(region: number): string[] {
  const percent = (x: number): string => `${Math.round(x * 100)}%`;
  const needs =
    humans.regionPopulationOf(region) > 0
      ? `регион: еды в запасе на ${Math.floor(nature.stockMonthsOf(region))} мес., за год собрано ${percent(nature.foodRateOf(region))} нужного · воды ${percent(nature.waterRateOf(region))} нужного`
      : "регион: людей нет";
  return [
    needs,
    `регион: лес ${Math.round(nature.woodOf(region))} из 100 · недра ${fmt(nature.oreOf(region))} · устойчивость ${Math.round(nature.stabilityOf(region))}%`,
  ];
}

function showCell(cellId: number | null): void {
  selectedCell = cellId;
  if (cellId === null) {
    hud.setInfo([]);
    return;
  }
  const t = world.terrain[cellId];
  const region = world.regionOfCell[cellId];
  const wind = Math.hypot(climate.windEast[cellId], climate.windNorth[cellId]);
  const water = ocean.waterTemperature(cellId);
  const zone = geology.zoneOf(cellId);
  const soil = soils.kindOf(cellId);
  const marine = water === null ? 0 : Math.round(vegetation.totalOf(cellId, true));
  hud.setInfo([
    `Ячейка ${cellId} · регион ${region} · блок ${world.regions[region].block}`,
    `${SURFACE_NAMES[t.surface]} · высота ${t.height} м · суша ${Math.round(t.landShare * 100)}%`,
    `температура ${climate.temperature[cellId].toFixed(1)} °C · осадки ${Math.round(climate.precipitation[cellId])} мм/мес`,
    `влажность ${Math.round(climate.humidity[cellId] * 100)}% · ветер ${wind.toFixed(1)} м/с`,
    ...(water === null ? [] : [`вода ${water.toFixed(1)} °C`]),
    `уровень моря ${ocean.seaLevel >= 0 ? "+" : ""}${ocean.seaLevel.toFixed(2)} м`,
    ...(zone === null
      ? []
      : [`зона: ${zoneName(zone)} · накопитель ${Math.round(geology.accumulatorOf(cellId) * 100)}%`]),
    ...(t.landShare > 0 ? [`запас недр ${Math.round(geology.reserveOf(cellId))}`] : []),
    ...(t.landShare > 0
      ? [
          `сток ${Math.round(hydrology.flowOf(cellId))} мм/мес${hydrology.isRiver(cellId) ? " (река)" : ""} · снег ${Math.round(hydrology.snowOf(cellId))} · лёд ${Math.round(hydrology.iceOf(cellId))}`,
          `озеро ${Math.round(hydrology.lakeOf(cellId))} · подземные воды ${Math.round(hydrology.groundOf(cellId))}`,
        ]
      : []),
    ...(soil === null
      ? []
      : [
          `почва: ${soilName(soil)} · плодородие ${Math.round(soils.fertilityOf(cellId))}% (потолок ${soils.ceilingOf(cellId)}%) · загрязнение ${Math.round(soils.pollutionOf(cellId))}`,
        ]),
    ...(t.landShare > 0 ? [vegetationLine(cellId)] : []),
    ...(marine >= 1 ? [`морские травы и водоросли ${marine}`] : []),
    microbesLine(cellId, t.landShare > 0, t.landShare < 1),
    animalsLine(cellId),
    ...(t.landShare > 0
      ? [
          humansLine(cellId),
          relationsLine(world, humans, seed, world.regions[region].block),
          ...damLines(humans.threatState(), cellId, ocean.seaLevel),
          researchLine(humans.threatState(), world.regions[region].block),
          landUseLine(cellId),
          ...natureLines(region),
          `запасы блока: сырьё ${fmt(humans.rawOf(world.regions[region].block))} · средства ${fmt(humans.fundsOf(world.regions[region].block))}`,
        ]
      : []),
    `соседей: ${world.cells[cellId].neighbors.length}`,
  ]);
}

try {
  globe = new Globe(
    root,
    world,
    showCell,
    (dt) => {
      let climateChanged = false;
      for (const tick of clock.advance(dt)) {
        climate.onTick(tick);
        // Океан с учётом береговых дамб.
        withCoastDams(tick, ocean, humans.threatState(), () => ocean.onTick(tick));
        geology.onTick(tick);
        // Вода после геологии: календарь мог поменять рельеф в этот же год. Плотины держат свой запас.
        withRiverDams(tick, hydrology, humans.threatState(), () => hydrology.onTick(tick));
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
        if (tick.kind === "month") climateChanged = true;
      }
      if (climateChanged) {
        globe?.refresh();
        showCell(selectedCell);
      }
      showDate();
    },
    climate,
    ocean,
    hydrology,
    soils,
    vegetation,
    animals,
    humans,
    landUse,
    nature,
  );
  globe.addOverlay(new CityDots(world, humans));
  globe.addOverlay(new DamMarks(world, humans));
} catch {
  root.textContent = "Не удалось запустить глобус: браузер не поддерживает WebGL.";
}
hud.setSpeed("pause");
hud.setLayer("map");
hud.setAnimalGroup(animalGroup);
globe?.setAnimalGroup(animalGroup);
hud.setIndicator(indicator);
globe?.setIndicator(indicator);
showDate();
