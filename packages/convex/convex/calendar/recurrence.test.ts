import { describe, expect, test } from "bun:test";
import { expandSeries, parseRule, ruleLine } from "./recurrence";

const NY = "America/New_York";
const iso = (ms: number) => new Date(ms).toISOString();
const timed = (start: string, minutes: number) => ({ start: Date.parse(start), end: Date.parse(start) + minutes * 60_000, all_day: false, time_zone: NY });
const wide = [0, Date.parse("2100-01-01")] as const;

describe("repeat rules", () => {
  test("weekly on chosen days keeps the wall time and Google's occurrence ids", () => {
    const series = timed("2026-12-21T09:00:00-05:00", 60);
    const out = expandSeries(series, parseRule("RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR;COUNT=5", false), ...wide);
    expect(out.map((o) => iso(o.start))).toEqual([
      "2026-12-21T14:00:00.000Z", "2026-12-23T14:00:00.000Z", "2026-12-25T14:00:00.000Z",
      "2026-12-28T14:00:00.000Z", "2026-12-30T14:00:00.000Z",
    ]);
    expect(out[0].id_suffix).toBe("20261221T140000Z");
    expect(out.every((o) => o.end - o.start === 3_600_000)).toBe(true);
  });

  test("a series crossing daylight saving keeps 9:00 local", () => {
    const series = timed("2027-03-08T09:00:00-05:00", 30);
    const out = expandSeries(series, parseRule("FREQ=WEEKLY", false), Date.parse("2027-03-01"), Date.parse("2027-03-23"));
    expect(out.map((o) => iso(o.start))).toEqual([
      "2027-03-08T14:00:00.000Z", "2027-03-15T13:00:00.000Z", "2027-03-22T13:00:00.000Z",
    ]);
  });

  test("intervals, UNTIL, and months without the day", () => {
    const every2 = expandSeries(timed("2026-12-01T18:00:00-05:00", 60), parseRule("FREQ=DAILY;INTERVAL=2;UNTIL=20261207T235959Z", false), ...wide);
    expect(every2.map((o) => iso(o.start).slice(0, 10))).toEqual(["2026-12-01", "2026-12-03", "2026-12-05", "2026-12-07"]);
    const monthly = expandSeries(timed("2027-01-31T10:00:00-05:00", 60), parseRule("FREQ=MONTHLY;COUNT=4", false), ...wide);
    expect(monthly.map((o) => iso(o.start).slice(0, 10))).toEqual(["2027-01-31", "2027-03-31", "2027-05-31", "2027-07-31"]);
  });

  test("all-day series use dates and date-only ids", () => {
    const series = { start: Date.UTC(2028, 1, 29), end: Date.UTC(2028, 2, 1), all_day: true };
    const out = expandSeries(series, parseRule("FREQ=YEARLY;COUNT=2", true), ...wide);
    expect(out.map((o) => o.id_suffix)).toEqual(["20280229", "20320229"]);
    const weekly = expandSeries({ start: Date.UTC(2026, 11, 21), end: Date.UTC(2026, 11, 22), all_day: true }, parseRule("FREQ=WEEKLY;BYDAY=MO,TH;UNTIL=20261231", true), ...wide);
    expect(weekly.map((o) => o.id_suffix)).toEqual(["20261221", "20261224", "20261228", "20261231"]);
  });

  test("COUNT counts occurrences before the window, which are left out", () => {
    const series = timed("2026-12-01T09:00:00-05:00", 60);
    const out = expandSeries(series, parseRule("FREQ=DAILY;COUNT=10", false), Date.parse("2026-12-08T00:00:00Z"), Date.parse("2027-01-01"));
    expect(out.map((o) => iso(o.start).slice(0, 10))).toEqual(["2026-12-08", "2026-12-09", "2026-12-10"]);
  });

  test("rules it cannot expand exactly are refused", () => {
    expect(() => parseRule("FREQ=MONTHLY;BYDAY=1MO", false)).toThrow("weekly");
    expect(() => parseRule("FREQ=WEEKLY;BYSETPOS=1", false)).toThrow("BYSETPOS");
    expect(() => parseRule("FREQ=HOURLY", false)).toThrow("FREQ");
    expect(() => parseRule("FREQ=DAILY;COUNT=2;UNTIL=20270101", true)).toThrow("not both");
    expect(() => parseRule("FREQ=DAILY;UNTIL=20270101", false)).toThrow("UTC");
    expect(() => parseRule("FREQ=DAILY;UNTIL=20270101T000000Z", true)).toThrow("date");
    expect(() => parseRule("FREQ=DAILY;INTERVAL=0", false)).toThrow("INTERVAL");
    expect(() => expandSeries(timed("2026-12-22T09:00:00-05:00", 60), parseRule("FREQ=WEEKLY;BYDAY=MO", false), ...wide)).toThrow("first occurrence");
    expect(() => expandSeries({ ...timed("2026-12-22T09:00:00-05:00", 60), time_zone: "Mars/Base" }, parseRule("FREQ=DAILY", false), ...wide)).toThrow("time zone");
  });

  test("rules are stored normalized", () => {
    expect(ruleLine(parseRule("freq=weekly;byday=fr,mo;interval=1", false), false)).toBe("RRULE:FREQ=WEEKLY;BYDAY=MO,FR");
    expect(ruleLine(parseRule("FREQ=DAILY;UNTIL=20270101T045959Z", false), false)).toBe("RRULE:FREQ=DAILY;UNTIL=20270101T045959Z");
    expect(ruleLine(parseRule("FREQ=DAILY;UNTIL=20270101", true), true)).toBe("RRULE:FREQ=DAILY;UNTIL=20270101");
  });
});
