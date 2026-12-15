import { describe, expect, test } from "bun:test";
import { flingDistance, itemAt, nearestRow, restRow } from "./wheelMath";

// Minutes in five minute stops: 12 items, drawn 7 times, resting in copy 3.
const N = 12;
const COPIES = 7;

describe("looping wheel rows", () => {
  test("a row shows its item in any copy, negative rows included", () => {
    expect(itemAt(36, N)).toBe(0);
    expect(itemAt(35, N)).toBe(11);
    expect(itemAt(-1, N)).toBe(11);
  });

  test("the wheel rests in the middle copy", () => {
    expect(restRow(0, N, COPIES)).toBe(36);
    expect(restRow(11, N, COPIES)).toBe(47);
    expect(restRow(4, N, 1)).toBe(4);
  });

  test(":00 to :55 is one step back, not eleven forward", () => {
    expect(nearestRow(36, 11, N, COPIES)).toBe(35);
  });

  test(":55 to :00 is one step forward", () => {
    expect(nearestRow(47, 0, N, COPIES)).toBe(48);
  });

  test("an item halfway round goes forward", () => {
    expect(nearestRow(36, 6, N, COPIES)).toBe(42);
  });

  test("a target outside the drawn rows falls back to the rest row", () => {
    expect(nearestRow(0, 11, N, COPIES)).toBe(restRow(11, N, COPIES));
  });
});

describe("wheel fling", () => {
  const ROW = 36;
  test("a short flick coasts under a row, so the snap adds just one", () => {
    expect(flingDistance(800) / ROW).toBeLessThan(1.2);
    expect(flingDistance(400) / ROW).toBeLessThan(1);
  });
  test("a hard fling still spins several rows", () => {
    expect(flingDistance(4000) / ROW).toBeGreaterThan(5);
  });
  test("the system fast rate carried the same short flick further", () => {
    expect(flingDistance(800, 0.99)).toBeGreaterThan(2 * flingDistance(800));
  });
});
