import { afterAll, beforeAll, expect, test } from "bun:test";
import {
  addMonths,
  dayLabel,
  monthWeeks,
  nearestSlot,
  parseTimeText,
  timeSlots,
} from "./calendarPickers";

const zone = process.env.TZ;
beforeAll(() => {
  process.env.TZ = "America/New_York";
});
afterAll(() => {
  process.env.TZ = zone;
});

test("typed times read the way people write them", () => {
  expect(parseTimeText("4pm")).toBe("16:00");
  expect(parseTimeText("4:30 p.m.")).toBe("16:30");
  expect(parseTimeText("4p")).toBe("16:00");
  expect(parseTimeText("12am")).toBe("00:00");
  expect(parseTimeText("12pm")).toBe("12:00");
  expect(parseTimeText("16:30")).toBe("16:30");
  expect(parseTimeText("1630")).toBe("16:30");
  expect(parseTimeText("0930")).toBe("09:30");
  expect(parseTimeText("noon")).toBe("12:00");
  expect(parseTimeText("0")).toBe("00:00");
});

test("a bare hour keeps the half of the day it replaces", () => {
  expect(parseTimeText("5", "16:00")).toBe("17:00");
  expect(parseTimeText("5", "09:00")).toBe("05:00");
  expect(parseTimeText("12", "16:00")).toBe("12:00");
  expect(parseTimeText("12", "09:00")).toBe("00:00");
  expect(parseTimeText("08", "16:00")).toBe("08:00");
});

test("nonsense is not a time", () => {
  expect(parseTimeText("")).toBeNull();
  expect(parseTimeText("13pm")).toBeNull();
  expect(parseTimeText("4:75")).toBeNull();
  expect(parseTimeText("25")).toBeNull();
  expect(parseTimeText("soon")).toBeNull();
});

test("end times on the start's day come after it, with the length", () => {
  const slots = timeSlots({ day: "2026-12-23", time: "16:00" }, "2026-12-23");
  expect(slots[0]).toMatchObject({ time: "16:15", hint: "15m" });
  expect(slots[3]).toMatchObject({ time: "17:00", hint: "1h" });
  expect(slots.at(-1)?.time).toBe("23:45");
  expect(timeSlots({ day: "2026-12-23", time: "16:00" }, "2026-12-24")).toHaveLength(96);
});

test("the nearest slot is the next one at or after a time", () => {
  const slots = timeSlots();
  expect(slots[nearestSlot(slots, "16:00")].time).toBe("16:00");
  expect(slots[nearestSlot(slots, "16:05")].time).toBe("16:15");
  expect(slots[nearestSlot(slots, "23:59")].time).toBe("23:45");
});

test("a month grid covers whole weeks", () => {
  const weeks = monthWeeks("2026-12-01", 0);
  expect(weeks[0][0]).toBe("2026-11-29");
  expect(weeks.at(-1)?.at(-1)).toBe("2027-01-02");
  expect(weeks).toHaveLength(5);
  expect(monthWeeks("2026-12-01", 1)[0][0]).toBe("2026-11-30");
  expect(addMonths("2026-12-01", 1)).toBe("2027-01-01");
  expect(addMonths("2026-01-01", -1)).toBe("2025-12-01");
});

test("day labels add the year only when it differs", () => {
  expect(dayLabel("2026-12-23", "2026-12-21")).not.toContain("2026");
  expect(dayLabel("2027-01-04", "2026-12-21")).toContain("2027");
});
