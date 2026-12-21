import { describe, expect, test } from "bun:test";
import { describeRecurrence, fitUntil, occurrencesBefore, originalStart, retime, shiftRuleDays, truncateRecurrence } from "./recurrence";
import { NO_REPEAT, moveRepeatDays, repeatChoices, repeatFormOf, repeatLines } from "./calendarRepeat";
import { planSeriesDelete, planSeriesEdit } from "./seriesPlan";
import type { CalendarEvent } from "./calendarTypes";

const NY = "America/New_York";
const HOUR = 3_600_000;

describe("series helpers", () => {
  test("an occurrence's original start comes from its id", () => {
    expect(originalStart("abc_20270104T140000Z", "abc")).toBe(Date.UTC(2027, 0, 4, 14));
    expect(originalStart("abc_20270104", "abc")).toBe(Date.UTC(2027, 0, 4));
    expect(originalStart("other_20270104", "abc")).toBeUndefined();
  });

  test("truncating ends the rule just before the occurrence, count or not", () => {
    expect(truncateRecurrence(["RRULE:FREQ=WEEKLY;COUNT=6", "EXDATE:20270101T140000Z"], Date.UTC(2027, 0, 11, 14), false))
      .toEqual(["RRULE:FREQ=WEEKLY;UNTIL=20270111T135959Z", "EXDATE:20270101T140000Z"]);
    expect(truncateRecurrence(["RRULE:FREQ=DAILY;UNTIL=20271231"], Date.UTC(2027, 0, 11), true)).toEqual(["RRULE:FREQ=DAILY;UNTIL=20270110"]);
  });

  test("weekly days move with the series, other rules stay", () => {
    expect(shiftRuleDays("RRULE:FREQ=WEEKLY;BYDAY=MO,WE", 1)).toBe("RRULE:FREQ=WEEKLY;BYDAY=TU,TH");
    expect(shiftRuleDays("RRULE:FREQ=WEEKLY;BYDAY=SA", 2)).toBe("RRULE:FREQ=WEEKLY;BYDAY=MO");
    expect(shiftRuleDays("RRULE:FREQ=MONTHLY;BYDAY=2TU", 1)).toBe("RRULE:FREQ=MONTHLY;BYDAY=2TU");
  });

  test("retiming keeps the wall time across a clock change", () => {
    // Moved 9:00 → 10:00 in January; a July occurrence goes to 10:00 too.
    const jan = Date.parse("2027-01-04T09:00:00-05:00");
    const jul = Date.parse("2027-07-05T09:00:00-04:00");
    const moved = retime({ start: jul, end: jul + HOUR, all_day: false }, { start: jan, end: jan + HOUR, all_day: false }, { start: jan + HOUR, end: jan + 2 * HOUR, all_day: false }, NY);
    expect(new Date(moved.start).toISOString()).toBe("2027-07-05T14:00:00.000Z");
    expect(moved.end - moved.start).toBe(HOUR);
  });

  test("retiming to all day keeps the date", () => {
    const at = Date.parse("2027-01-04T09:00:00-05:00");
    const day = Date.UTC(2027, 0, 4);
    expect(retime({ start: at + 7 * 24 * HOUR, end: at + 7 * 24 * HOUR + HOUR, all_day: false }, { start: at, end: at + HOUR, all_day: false }, { start: day, end: day + 24 * HOUR, all_day: true }, NY))
      .toEqual({ start: Date.UTC(2027, 0, 11), end: Date.UTC(2027, 0, 12), all_day: true });
  });

  test("UNTIL follows the series between timed and all day", () => {
    expect(fitUntil(["RRULE:FREQ=DAILY;UNTIL=20270110"], false)).toEqual(["RRULE:FREQ=DAILY;UNTIL=20270110T235959Z"]);
    expect(fitUntil(["RRULE:FREQ=DAILY;UNTIL=20270110T235959Z"], true)).toEqual(["RRULE:FREQ=DAILY;UNTIL=20270110"]);
  });

  test("describes rules the way a person says them", () => {
    const start = Date.parse("2027-01-04T09:00:00-05:00");
    const base = { start, end: start + HOUR, all_day: false, time_zone: NY };
    expect(describeRecurrence({ ...base, recurrence: ["RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR;UNTIL=20270529T035959Z"] })).toBe("Every week on Monday, Wednesday and Friday, until May 28, 2027");
    expect(describeRecurrence({ ...base, recurrence: ["RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"] })).toBe("Every weekday");
    expect(describeRecurrence({ ...base, recurrence: ["RRULE:FREQ=MONTHLY;INTERVAL=2;COUNT=5"] })).toBe("Every 2 months on the 4th, 5 times");
    expect(describeRecurrence({ ...base, recurrence: ["RRULE:FREQ=DAILY"] })).toBe("Every day");
    expect(describeRecurrence({ ...base, recurrence: ["RRULE:FREQ=MONTHLY;BYMONTHDAY=1,15"] })).toBe("Repeats");
    expect(describeRecurrence(undefined)).toBe("Repeats");
  });

  test("counts the occurrences before a point", () => {
    const start = Date.UTC(2027, 0, 4, 14);
    expect(occurrencesBefore({ recurrence: ["RRULE:FREQ=DAILY;COUNT=10"], start, end: start + HOUR, all_day: false, time_zone: "UTC" }, start + 3 * 24 * HOUR)).toBe(3);
  });
});

describe("the editor's repeat", () => {
  test("choices name the start's day", () => {
    expect(repeatChoices("2027-01-05").map((c) => c.label)).toEqual([
      "Does not repeat", "Daily", "Every weekday (Mon to Fri)", "Weekly on Tuesday", "Monthly on the 5th", "Yearly on January 5",
    ]);
  });

  test("weekly names the chosen days", () => {
    expect(repeatChoices("2027-01-04", [3, 1])[3].label).toBe("Weekly on Monday and Wednesday");
    expect(repeatChoices("2027-01-04", [1])[3].label).toBe("Weekly on Monday");
  });

  test("builds the rule, and refuses what Google would not repeat", () => {
    const weekly = { ...NO_REPEAT, freq: "weekly" as const, days: [1, 3], ends: "after" as const, count: 8 };
    expect(repeatLines(weekly, "2027-01-04", false)).toEqual({ ok: true, lines: ["RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=8"] });
    expect(repeatLines({ ...weekly, days: [3] }, "2027-01-04", false)).toMatchObject({ ok: false, error: expect.stringContaining("Monday") });
    expect(repeatLines({ ...NO_REPEAT, freq: "weekdays" }, "2027-01-09", false)).toMatchObject({ ok: false });
    expect(repeatLines({ ...NO_REPEAT, freq: "daily", ends: "on", until: "2027-01-10" }, "2027-01-04", true)).toEqual({ ok: true, lines: ["RRULE:FREQ=DAILY;UNTIL=20270110"] });
    expect(repeatLines({ ...NO_REPEAT, freq: "daily", ends: "on", until: "2027-01-01" }, "2027-01-04", true)).toMatchObject({ ok: false });
    expect(repeatLines(NO_REPEAT, "2027-01-04", false)).toEqual({ ok: true, lines: null });
    expect(repeatLines({ ...NO_REPEAT, freq: "keep" }, "2027-01-04", false)).toEqual({ ok: true, lines: undefined });
  });

  test("reads a series back into the form, or keeps one it cannot show", () => {
    const start = Date.UTC(2027, 0, 4, 14);
    const occurrence = { recurring_event_id: "s", series: { recurrence: ["RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH;COUNT=4"], start, end: start + HOUR, all_day: false, time_zone: "UTC" } } as CalendarEvent;
    expect(repeatFormOf(occurrence, "2027-01-04")).toMatchObject({ freq: "weekly", interval: 2, days: [1, 4], ends: "after", count: 4 });
    expect(repeatFormOf({ recurring_event_id: "s" } as CalendarEvent, "2027-01-04").freq).toBe("keep");
    expect(repeatFormOf(undefined, "2027-01-04")).toMatchObject({ freq: "none", days: [1] });
  });

  test("a weekly day follows the start", () => {
    expect(moveRepeatDays({ ...NO_REPEAT, freq: "weekly", days: [1] }, "2027-01-04", "2027-01-05").days).toEqual([2]);
    expect(moveRepeatDays({ ...NO_REPEAT, freq: "weekly", days: [1, 3] }, "2027-01-04", "2027-01-05").days).toEqual([1, 3]);
  });
});

describe("series plans", () => {
  const start = Date.UTC(2027, 0, 4, 14);
  const series = { recurrence: ["RRULE:FREQ=DAILY;COUNT=5"], start, end: start + HOUR, all_day: false, time_zone: "UTC" };
  const rows = [0, 1, 2, 3, 4].map((i) => ({
    google_id: `s_${new Date(start + i * 24 * HOUR).toISOString().replace(/[-:]/g, "").slice(0, 15)}Z`, recurring_event_id: "s",
    start: start + i * 24 * HOUR, end: start + i * 24 * HOUR + HOUR, all_day: false, summary: "Gym", attendees: [], series,
  }));
  const opts = { clientId: "c", newSeriesId: "n", zone: "UTC", window: [0, start + 30 * 24 * HOUR] as [number, number] };

  test("this and following splits at the occurrence, the rest keep a shortened rule", () => {
    const plan = planSeriesEdit(rows[2], rows, "following", { summary: "Swim" }, opts);
    expect(plan.deletes).toEqual(rows.slice(2));
    expect(plan.inserts.map((r) => r.google_id)).toEqual(rows.slice(2).map((r) => r.google_id.replace("s_", "n_")));
    expect(plan.inserts.every((r) => r.summary === "Swim" && r.client_id!.startsWith("c_"))).toBe(true);
    expect(plan.next!.recurrence).toEqual(["RRULE:FREQ=DAILY;COUNT=3"]);
    expect(plan.patches.map((p) => p.set.series!.recurrence)).toEqual([["RRULE:FREQ=DAILY;UNTIL=20270106T135959Z"], ["RRULE:FREQ=DAILY;UNTIL=20270106T135959Z"]]);
  });

  test("a title for all events patches rows in place", () => {
    const plan = planSeriesEdit(rows[3], rows, "all", { summary: "Swim" }, opts);
    expect(plan.deletes).toEqual([]);
    expect(plan.inserts).toEqual([]);
    expect(plan.patches.map((p) => p.set.summary)).toEqual(["Swim", "Swim", "Swim", "Swim", "Swim"]);
  });

  test("a series without a known rule still moves its rows in place", () => {
    const bare = rows.map(({ series: _, ...row }) => row);
    const plan = planSeriesEdit(bare[1], bare, "all", { start: bare[1].start + HOUR, end: bare[1].end + HOUR }, opts);
    expect(plan.patches.map((p) => p.set.start)).toEqual(bare.map((r) => r.start + HOUR));
  });

  test("deleting this and following", () => {
    const plan = planSeriesDelete(rows[1], rows, "following");
    expect(plan.deletes).toEqual(rows.slice(1));
    expect(plan.scope).toBe("following");
    expect(planSeriesDelete(rows[0], rows, "following").scope).toBe("all");
  });
});
