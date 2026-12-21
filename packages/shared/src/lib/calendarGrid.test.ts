import { afterAll, beforeAll, expect, test } from "bun:test";
import type { CalendarEvent } from "./calendarTypes";
import { localDateTime } from "./calendar";
import {
  dayGrid,
  dayMinuteStamp,
  GRID_FOLD,
  GRID_HOUR,
  gridMinute,
  gridY,
  movedRange,
  pickedRange,
} from "./calendarGrid";

const zone = process.env.TZ;
beforeAll(() => {
  process.env.TZ = "America/New_York";
});
afterAll(() => {
  process.env.TZ = zone;
});

const DAY = "2026-03-10";
const at = (time: string, day = DAY) => localDateTime(day, time);
const make = (id: string, start: number, end: number, extra: Partial<CalendarEvent> = {}): CalendarEvent => ({
  _id: id,
  account_id: "a",
  calendar_google_id: "work",
  google_id: id,
  summary: id,
  start,
  end,
  all_day: false,
  attendees: [],
  status: "confirmed",
  updated_at: 1,
  ...extra,
});
const shape = (grid: ReturnType<typeof dayGrid>) =>
  grid.segments.map((s) => `${s.fold ? "~" : ""}${s.from / 60}-${s.to / 60}`);

test("draws the hours around events and folds the empty rest", () => {
  const grid = dayGrid(
    [make("a", at("09:30"), at("10:00")), make("b", at("11:00"), at("12:15")), make("c", at("18:00"), at("19:00"))],
    DAY,
  );
  // 9 to 1 joins up (an hour apart), 1 to 6 is five free hours and folds.
  expect(shape(grid)).toEqual(["~0-9", "9-13", "~13-18", "18-19", "~19-24"]);
  expect(grid.height).toBe(GRID_FOLD * 3 + 5 * GRID_HOUR);
  expect(grid.hours.map((h) => h.minute / 60)).toEqual([9, 10, 11, 12, 18]);
});

test("an empty day is one fold, and an opened fold draws to scale", () => {
  expect(shape(dayGrid([], DAY))).toEqual(["~0-24"]);
  const grid = dayGrid([make("a", at("09:00"), at("10:00"))], DAY, { open: new Set([10 * 60]) });
  expect(shape(grid)).toEqual(["~0-9", "9-24"]);
});

test("today keeps the hour holding now", () => {
  const grid = dayGrid([make("a", at("09:00"), at("10:00"))], DAY, { now: at("15:20") });
  expect(shape(grid)).toEqual(["~0-9", "9-10", "~10-15", "15-16", "~16-24"]);
});

test("pixels and minutes map both ways, through folds too", () => {
  const grid = dayGrid([make("a", at("09:00"), at("11:00"))], DAY);
  expect(gridY(grid, 9 * 60)).toBe(GRID_FOLD);
  expect(gridY(grid, 10 * 60)).toBe(GRID_FOLD + GRID_HOUR);
  expect(gridMinute(grid, GRID_FOLD + GRID_HOUR / 2)).toBe(9.5 * 60);
  // Halfway down the leading fold is halfway through its nine hours.
  expect(gridMinute(grid, GRID_FOLD / 2)).toBe(4.5 * 60);
  expect(gridMinute(grid, -50)).toBe(0);
  expect(gridMinute(grid, 1e6)).toBe(24 * 60);
});

test("events that run at once take side by side columns", () => {
  const grid = dayGrid(
    [
      make("long", at("09:00"), at("12:00")),
      make("x", at("09:30"), at("10:00")),
      make("y", at("10:00"), at("11:00")),
      make("later", at("13:00"), at("14:00")),
    ],
    DAY,
  );
  const card = (id: string) => grid.cards.find((c) => c.event._id === id)!;
  expect(card("long")).toMatchObject({ column: 0, columns: 2 });
  // y starts as x ends, so it reuses x's column.
  expect(card("x")).toMatchObject({ column: 1, columns: 2 });
  expect(card("y")).toMatchObject({ column: 1, columns: 2 });
  expect(card("later")).toMatchObject({ column: 0, columns: 1 });
});

test("an event running past midnight is clipped to the day", () => {
  const grid = dayGrid([make("late", at("23:00"), at("01:00", "2026-03-11"))], DAY);
  expect(grid.cards[0]).toMatchObject({ from: 23 * 60, to: 24 * 60 });
  expect(shape(grid)).toEqual(["~0-23", "23-24"]);
});

test("a moved event keeps its length and snaps to the quarter hour", () => {
  const event = make("a", at("09:00"), at("10:30"));
  expect(movedRange(event, "2026-03-12", 14 * 60 + 7)).toEqual({
    start: at("14:00", "2026-03-12"),
    end: at("15:30", "2026-03-12"),
  });
  // Never past the end of the day.
  expect(movedRange(event, DAY, 23 * 60).start).toBe(at("22:30"));
});

test("a picked range snaps, runs either way and is never empty", () => {
  expect(pickedRange(DAY, 14 * 60 + 50, 13 * 60 + 10)).toEqual({ start: at("13:15"), end: at("14:45") });
  expect(pickedRange(DAY, 9 * 60, 9 * 60 + 2, 30)).toEqual({ start: at("09:00"), end: at("09:30") });
});

test("a wall clock minute stays honest on the day clocks spring forward", () => {
  // 2026-03-08 is a 23 hour day in New York.
  expect(new Date(dayMinuteStamp("2026-03-08", 15 * 60)).getHours()).toBe(15);
});
