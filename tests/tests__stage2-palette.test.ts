import { test } from "node:test";
import assert from "node:assert/strict";
import { precipitationColor, temperatureColor } from "../src/render/palette.ts";

test("цвета слоёв климата в допустимых пределах, в том числе для крайних значений", () => {
  for (const t of [-200, -60, -30, -10, 0, 12, 22, 32, 45, 200]) {
    for (const v of temperatureColor(t)) assert.ok(v >= 0 && v <= 1, `температура ${t}`);
  }
  for (const p of [-5, 0, 4, 30, 80, 160, 250, 400, 5000]) {
    for (const v of precipitationColor(p)) assert.ok(v >= 0 && v <= 1, `осадки ${p}`);
  }
});

test("холод синий, жара красная; сухо песочное, влажно синее", () => {
  const cold = temperatureColor(-25);
  const hot = temperatureColor(35);
  assert.ok(cold[2] > cold[0]);
  assert.ok(hot[0] > hot[2]);
  const dry = precipitationColor(0);
  const wet = precipitationColor(250);
  assert.ok(dry[0] > dry[2]);
  assert.ok(wet[2] > wet[0]);
});
