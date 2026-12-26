import { test } from "node:test";
import assert from "node:assert/strict";
import {
  knowledgeOf, newThreats, noteEvent, noteSlowYear, SLOW_FIRST, threatsTick, validateThreats,
} from "../src/sim/threats.ts";

const year = { kind: "year", hours: 0 } as const;

test("10 обычных бед дают понимание причины, у других блоков ничего", () => {
  const s = newThreats(6);
  for (let i = 0; i < 10; i++) noteEvent(s, 1, 4, 5);
  assert.equal(knowledgeOf(s, 1, 4), 1);
  assert.equal(knowledgeOf(s, 2, 4), 0);
});

test("сильная беда идёт за две, слабая за половину", () => {
  const s = newThreats(6);
  for (let i = 0; i < 5; i++) noteEvent(s, 0, 0, 9);
  for (let i = 0; i < 10; i++) noteEvent(s, 0, 1, 2);
  assert.equal(knowledgeOf(s, 0, 0), 1);
  assert.equal(knowledgeOf(s, 0, 1), 0.5);
});

test("20 лет помнят всё, к 50 годам треть и дальше не падает", () => {
  const s = newThreats(6);
  for (let i = 0; i < 10; i++) noteEvent(s, 0, 0, 5);
  for (let y = 0; y < 20; y++) threatsTick(year, s);
  assert.equal(knowledgeOf(s, 0, 0), 1);
  for (let y = 0; y < 30; y++) threatsTick(year, s);
  assert.ok(Math.abs(knowledgeOf(s, 0, 0) - 1 / 3) < 0.01);
  for (let y = 0; y < 100; y++) threatsTick(year, s);
  assert.ok(knowledgeOf(s, 0, 0) > 0.32);
});

test("медленная беда понимается за 20 лет", () => {
  const s = newThreats(6);
  for (let y = 0; y < 20; y++) {
    noteSlowYear(s, 0, SLOW_FIRST);
    threatsTick(year, s);
  }
  assert.equal(knowledgeOf(s, 0, SLOW_FIRST), 1);
});

test("знание переживает сохранение, повреждённое отклоняется", () => {
  const s = newThreats(6);
  noteEvent(s, 3, 2, 5);
  assert.deepEqual(validateThreats(JSON.parse(JSON.stringify(s)), 6), s);
  assert.equal(validateThreats({ known: [1] }, 6), null);
});
