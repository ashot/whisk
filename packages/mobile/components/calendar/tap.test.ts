import { expect, test } from "bun:test";
import { leftTap } from "./tap";

test("a finger that stays within 10pt is a tap", () => {
  const start = { pageX: 150, pageY: 520 };
  expect(leftTap(start, { pageX: 156, pageY: 526 })).toBe(false);
});

test("a sideways drag across a row is not a tap", () => {
  // QA's drag: 150 to 390pt at y=520, all inside the full-width row.
  const start = { pageX: 150, pageY: 520 };
  expect(leftTap(start, { pageX: 165, pageY: 520 })).toBe(true);
  expect(leftTap(start, { pageX: 390, pageY: 520 })).toBe(true);
});

test("no recorded start never cancels", () => {
  expect(leftTap(null, { pageX: 999, pageY: 0 })).toBe(false);
});
