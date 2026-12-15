import { expect, test } from "bun:test";
import { horizonNote } from "./horizon";

const min = "2026-11-15";
const max = "2027-02-14";

test("a month running past the synced window says how far it goes", () => {
  expect(horizonNote("2027-02", min, max)).toMatch(/^Synced through Feb 14$/);
  expect(horizonNote("2026-11", min, max)).toMatch(/^Synced from Nov 15$/);
});

test("a fully synced month says nothing, even when the window ends on its last day", () => {
  expect(horizonNote("2026-12", min, max)).toBeNull();
  expect(horizonNote("2027-02", min, "2027-02-28")).toBeNull();
});
