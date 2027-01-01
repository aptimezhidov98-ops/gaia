// Исправления перед этапом 7: маленькие группы людей растут, о неполном сохранении предупреждают.
import test from "node:test";
import assert from "node:assert/strict";
import { wholePeople } from "../src/sim/society.ts";
import { Climate } from "../src/sim/climate.ts";
import { GameClock } from "../src/sim/clock.ts";
import { Rng } from "../src/sim/random.ts";
import { MemoryStorage } from "../src/sim/save.ts";
import { createWorld, DEFAULT_SETTINGS } from "../src/sim/world.ts";
import { doLoad, doSave, SLOT } from "../src/ui/saveLoad.ts";

test("маленькая группа растёт, доли человека не теряются", () => {
  let people = 20;
  for (let y = 1; y <= 100; y++) people += wholePeople(people * 0.01, y, 3);
  assert.ok(people > 45 && people < 65, `20 человек за сто лет: ${people}`);
  let gone = 0;
  for (let y = 1; y <= 100; y++) gone += wholePeople(-0.3, y, 5);
  assert.ok(gone > -35 && gone < -25, `убыль: ${gone}`);
  assert.equal(wholePeople(0, 7, 2), 0);
});

test("неполное сохранение нынешнего формата: есть предупреждение, у полного его нет", () => {
  const world = createWorld(DEFAULT_SETTINGS);
  const climate = new Climate(world);
  const storage = new MemoryStorage();
  doSave(storage, 1, DEFAULT_SETTINGS, new GameClock(), new Rng(1), climate);
  const load = () => doLoad(storage, DEFAULT_SETTINGS, new GameClock(), new Rng(1), climate).message;
  assert.doesNotMatch(load(), /неполное/);
  const data = JSON.parse(storage.get(SLOT)!);
  delete data.climate;
  storage.set(SLOT, JSON.stringify(data));
  assert.match(load(), /неполное/);
});
