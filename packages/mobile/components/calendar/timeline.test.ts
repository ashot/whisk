import { afterAll, beforeAll, expect, test } from "bun:test";
import { localDateTime } from "@mail/shared/src/lib/calendar";
import type { CalendarEvent } from "@mail/shared/src/lib/calendarTypes";
import { dayLayout } from "@mail/shared/src/lib/calendarLayout";
import {
  MIN_BLOCK_HEIGHT,
  MIN_MINUTES,
  MIN_TAP_HEIGHT,
  TOP_INSET,
  blockHeight,
  blockHitSlops,
  initialMinute,
  landingMinute,
} from "./timeline";

const zone = process.env.TZ;
beforeAll(() => {
  process.env.TZ = "America/Los_Angeles";
});
afterAll(() => {
  process.env.TZ = zone;
});

const DAY = "2026-12-15";
const event = (id: string, from: string, to: string, day = DAY): CalendarEvent => ({
  _id: id,
  account_id: "a",
  calendar_google_id: "c",
  google_id: id,
  summary: id,
  start: localDateTime(day, from),
  end: localDateTime(day, to),
  all_day: false,
  status: "confirmed",
  attendees: [],
  updated_at: 0,
});

/** Whether any event shows cut by the top edge when the timeline scrolls
 *  to `minute`: the edge sits TOP_INSET points above that hour's rule. */
const cut = (events: CalendarEvent[], minute: number) => {
  const edge = minute - (TOP_INSET / 64) * 60;
  return dayLayout(events, DAY, MIN_MINUTES).timed.some((i) => i.startMinute < edge + 0.001 && i.endMinute > edge);
};

test("an ended event that finishes right on the opening hour does not show as a sliver", () => {
  // QA, Dec 15 at 5:17 PM: GI 1:30 to 2:00 PM showed its last 8pt under a
  // 2 PM top.
  const events = [event("gi", "13:30", "14:00"), event("soccer", "16:30", "18:00")];
  const now = localDateTime(DAY, "17:17");
  for (const viewport of [480, 560, 600]) {
    const top = initialMinute(events, DAY, DAY, now, viewport);
    expect(top).not.toBe(14 * 60);
    expect(cut(events, top)).toBe(false);
    expect(top).toBeLessThanOrEqual(13 * 60);
  }
});

test("a saved event lands an hour above, without cutting the block before it", () => {
  const events = [event("gi", "13:30", "14:00"), event("saved", "15:00", "15:30")];
  const top = landingMinute(events, DAY, 15 * 60, 480);
  expect(top).toBe(13 * 60);
  expect(cut(events, top)).toBe(false);
  expect(landingMinute([event("saved", "15:20", "16:00")], DAY, 15 * 60 + 20, 480)).toBe(14 * 60);
  // A late event clamps to the bottom of the day.
  expect(landingMinute([event("late", "23:00", "23:30")], DAY, 23 * 60, 480)).toBe(16 * 60);
});

test("back-to-back ended events above the now line open whole, on an hour", () => {
  const events = [event("revenue", "13:00", "13:30"), event("gi", "13:30", "14:00"), event("soccer", "16:30", "18:00")];
  for (const time of ["16:39", "17:02", "17:06"]) {
    const top = initialMinute(events, DAY, DAY, localDateTime(DAY, time), 560);
    expect(top % 60).toBe(0);
    expect(cut(events, top)).toBe(false);
    expect(top).toBeLessThanOrEqual(13 * 60);
  }
});

test("the top walks up through a chain of overlapping events", () => {
  const events = [event("a", "12:20", "13:10"), event("b", "13:00", "13:50"), event("c", "13:40", "14:30")];
  const top = initialMinute(events, DAY, DAY, localDateTime(DAY, "17:30"), 560);
  expect(cut(events, top)).toBe(false);
  expect(top).toBe(12 * 60);
});

test("the now line stays on screen even if an early event is cut", () => {
  const events = [event("long", "06:00", "16:00")];
  const now = localDateTime(DAY, "17:00");
  const top = initialMinute(events, DAY, DAY, now, 480);
  expect(17 * 60 - top).toBeLessThan(480);
});

test("another day opens on the hour before its first event, else 7 AM", () => {
  expect(initialMinute([event("x", "09:30", "10:00")], DAY, "2026-12-14", 0)).toBe(9 * 60);
  expect(initialMinute([event("x", "09:00", "10:00")], DAY, "2026-12-14", 0)).toBe(8 * 60);
  expect(initialMinute([], DAY, "2026-12-14", 0)).toBe(7 * 60);
});

test("a 15 minute block draws one line tall and taps at 44pt", () => {
  const items = dayLayout([event("nanny", "14:45", "15:00")], DAY, MIN_MINUTES).timed;
  const height = blockHeight(items[0]);
  expect(height).toBe(MIN_BLOCK_HEIGHT);
  const slop = blockHitSlops(items).nanny;
  expect(height + slop.top + slop.bottom).toBe(MIN_TAP_HEIGHT);
});

test("a tap area never reaches over a neighbour in its column", () => {
  const items = dayLayout(
    [event("a", "14:00", "14:15"), event("b", "14:15", "14:30"), event("c", "14:40", "15:30")],
    DAY,
    MIN_MINUTES,
  ).timed;
  const slops = blockHitSlops(items);
  expect(slops.a.bottom).toBe(0);
  expect(slops.b.top).toBe(0);
  // b ends drawn at 14:15 + 22pt; c starts at 14:40, so b reaches only into the gap.
  const gap = ((40 - 15) / 60) * 64 - MIN_BLOCK_HEIGHT;
  expect(slops.b.bottom).toBeCloseTo(Math.min(gap, 11));
  expect(slops.c).toEqual({ top: 0, bottom: 0 });
});
