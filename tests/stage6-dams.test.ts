// Этап 6, часть 4б: береговые дамбы и речные плотины.
import test from "node:test";
import assert from "node:assert/strict";
import { damsOf, damsTick, withCoastDams, withRiverDams, type DamSources } from "../src/sim/dams.ts";
import { TECHS } from "../src/sim/research.ts";
import { newResearch, validateResearch } from "../src/sim/researchState.ts";
import { newThreats, THREAT_NAMES, type ThreatState } from "../src/sim/threats.ts";

const YEAR = { kind: "year" };
const MONTH = { kind: "month" };

/** Один блок, одна приморская ячейка с городом. */
function setup(knows: boolean, funds: number) {
  const threats = newThreats(1);
  threats.research = newResearch(1);
  threats.research.done[TECHS.findIndex((t) => t.name === "инженерия водных сооружений")] = 1;
  if (knows) threats.known[THREAT_NAMES.indexOf("рост моря")] = 1;
  const state = { population: [2_000_000], funds: [funds], cities: { ids: [0] }, threats };
  const src = {
    world: { terrain: [{ landShare: 0.5 }], regions: [{ block: 0 }], regionOfCell: [0], blocks: [{}] },
    humans: { getState: () => state, restore: () => {} },
    water: { isRiver: () => false },
    ocean: { seaLevel: 0.2 },
  } as unknown as DamSources;
  return { src, state };
}

/** Состояние с одной дамбой: вид, уровень, состояние. */
function withDam(kind: number, level: number, shape: number): ThreatState {
  return { research: { dams: [0, kind, level, shape] } } as unknown as ThreatState;
}

test("дамба строится постепенно и только когда угроза понята", () => {
  const blind = setup(false, 100000);
  damsTick(YEAR, blind.src);
  assert.equal(damsOf(blind.state.threats).length, 0);

  const { src, state } = setup(true, 100000);
  damsTick(YEAR, src);
  assert.deepEqual(damsOf(state.threats), [{ cell: 0, kind: 0, level: 1, state: 0.25 }]);
  damsTick(YEAR, src);
  assert.equal(damsOf(state.threats)[0].state, 0.5);
});

test("без денег дамба слабеет и пропадает", () => {
  const { src, state } = setup(true, 100000);
  damsTick(YEAR, src);
  state.funds[0] = 0;
  for (let y = 0; y < 3; y++) damsTick(YEAR, src);
  assert.equal(damsOf(state.threats).length, 0);
});

test("за крепкой дамбой суша уходит намного медленнее", () => {
  const year = (s: ThreatState): number => {
    let landShare = [0.5];
    const ocean = {
      seaLevel: 0.5,
      getState: () => ({ landShare: landShare.slice() }),
      restore: (x: { landShare: number[] }) => (landShare = x.landShare),
    } as unknown as Parameters<typeof withCoastDams>[1];
    withCoastDams(YEAR, ocean, s, () => (landShare = [0.47]));
    return landShare[0];
  };
  assert.equal(year(withDam(0, 1, 1)), 0.499);
  assert.equal(year(withDam(0, 1, 0.25)), 0.47);
});

test("плотина держит запас воды", () => {
  let lake = [100];
  const water = {
    isRiver: () => true,
    getState: () => ({ lake: lake.slice() }),
    restore: (x: { lake: number[] }) => (lake = x.lake),
  } as unknown as Parameters<typeof withRiverDams>[1];
  // Вода без плотины утекала бы на четверть в месяц.
  withRiverDams(MONTH, water, withDam(1, 1, 1), () => (lake = [lake[0] * 0.75]));
  assert.equal(lake[0], 110);
});

test("дамбы сохраняются вместе с исследованиями", () => {
  const r = { ...newResearch(1), dams: [0, 1, 2, 0.75] };
  assert.deepEqual(validateResearch(JSON.parse(JSON.stringify(r)), 1)?.dams, r.dams);
  assert.equal(validateResearch({ ...r, dams: [0, 5, 2, 0.75] }, 1), null);
});
