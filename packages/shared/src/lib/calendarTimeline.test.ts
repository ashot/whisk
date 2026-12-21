import { afterAll, beforeAll, expect, test } from "bun:test";
import type { CalendarEvent } from "./calendarTypes";
import { localDateTime, utcDayStamp } from "./calendar";
import {
  agendaDay,
  agendaEventFacts,
  agendaTimeline,
  dayPart,
  overviewStrip,
} from "./calendarTimeline";

const zone = process.env.TZ;
beforeAll(() => {
  process.env.TZ = "America/New_York";
});
afterAll(() => {
  process.env.TZ = zone;
});

const DAY = "2026-03-10";
const at = (time: string, day = DAY) => localDateTime(day, time);
const make = (
  id: string,
  start: number,
  end: number,
  extra: Partial<CalendarEvent> = {},
): CalendarEvent => ({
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
const allDay = (id: string, from: string, days: number) =>
  make(id, utcDayStamp(from), utcDayStamp(from) + days * 86_400_000, { all_day: true });
const options = { now: at("08:00", "2026-03-01"), today: "2026-03-01", canCreate: true };
type Entry = ReturnType<typeof agendaDay>["entries"][number];
const name = (entry: Entry): string =>
  entry.kind === "event"
    ? entry.event._id
    : entry.kind === "part"
      ? `[${entry.part}]`
      : entry.kind === "overlap"
        ? `{${entry.events.map(name).join(" ")}}`
        : entry.kind;
const kinds = (day: ReturnType<typeof agendaDay>) => day.entries.map(name);

test("dayPart splits the day at 6 AM, noon, 5 PM and 10 PM", () => {
  expect(dayPart(0)).toBe("early");
  expect(dayPart(5 * 60 + 59)).toBe("early");
  expect(dayPart(6 * 60)).toBe("morning");
  expect(dayPart(11 * 60 + 59)).toBe("morning");
  expect(dayPart(12 * 60)).toBe("afternoon");
  expect(dayPart(17 * 60 - 1)).toBe("afternoon");
  expect(dayPart(17 * 60)).toBe("evening");
  expect(dayPart(22 * 60 - 1)).toBe("evening");
  expect(dayPart(22 * 60)).toBe("night");
  expect(dayPart(24 * 60)).toBe("night");
});

test("agendaDay puts all-day first, then parts, events and inner free gaps", () => {
  const rows = [
    allDay("birthday", DAY, 1),
    make("standup", at("10:00"), at("10:30")),
    make("lunch", at("12:00"), at("13:00")),
  ];
  const day = agendaDay(rows, DAY, options);
  // Free time before the first event and after the last is the edge of the
  // day, so only the gap between them draws.
  expect(kinds(day)).toEqual([
    "birthday", "[morning]", "standup", "gap", "[afternoon]", "lunch",
  ]);
  const gaps = day.entries.filter((entry) => entry.kind === "gap");
  expect(gaps.map((gap) => [gap.start, gap.end, gap.part])).toEqual([
    [at("10:30"), at("12:00"), "morning"],
  ]);
  expect(day.booked).toBe(90);
  expect(day.empty).toBe(false);
  expect(day.entries[0].kind === "event" && day.entries[0].part).toBeNull();
});

test("free time runs from one event to the next, past working hours", () => {
  const rows = [
    make("run", at("07:15"), at("07:45")),
    make("delivery", at("08:00"), at("09:00")),
    make("school", at("15:30"), at("17:00")),
    make("dinner", at("18:30"), at("20:00")),
  ];
  const gaps = (day: ReturnType<typeof agendaDay>) =>
    day.entries.flatMap((entry) => (entry.kind === "gap" ? [[entry.start, entry.end]] : []));
  // Under half an hour (7:45 to 8:00) is not worth a row.
  expect(gaps(agendaDay(rows, DAY, options))).toEqual([
    [at("09:00"), at("15:30")],
    [at("17:00"), at("18:30")],
  ]);
  // Today, free time starts at the next half hour and past gaps are gone.
  const today = { ...options, today: DAY, now: at("11:20") };
  expect(gaps(agendaDay(rows, DAY, today))).toEqual([
    [at("11:30"), at("15:30")],
    [at("17:00"), at("18:30")],
  ]);
  // A past day offers no free time at all.
  expect(gaps(agendaDay(rows, DAY, { ...options, now: at("12:00", "2026-03-12") }))).toEqual([]);
  expect(agendaDay([], DAY, { ...options, now: at("12:00", "2026-03-12") }).empty).toBe(true);
});

test("a day with no timed events keeps its one free row", () => {
  const day = agendaDay([allDay("birthday", DAY, 1)], DAY, options);
  expect(kinds(day)).toEqual(["birthday", "gap"]);
  expect(kinds(agendaDay([], DAY, options))).toEqual(["gap"]);
  // A declined event is not busy time, so the day still offers its row.
  const declined = make("skip", at("10:00"), at("11:00"), { my_response: "declined" });
  expect(kinds(agendaDay([declined], DAY, options))).toEqual(["gap", "skip"]);
});

test("parts are marked only when the day uses more than one", () => {
  const one = [make("a", at("09:00"), at("10:00")), make("b", at("11:00"), at("11:30"))];
  expect(kinds(agendaDay(one, DAY, { ...options, canCreate: false }))).toEqual(["a", "b"]);
  const two = [make("a", at("09:00"), at("10:00")), make("dinner", at("18:30"), at("20:00"))];
  // The afternoon has only free time, so it gets no marker of its own.
  expect(kinds(agendaDay(two, DAY, options))).toEqual([
    "[morning]", "a", "gap", "[evening]", "dinner",
  ]);
});

test("early mornings and late nights are named even alone", () => {
  const quiet = { ...options, canCreate: false };
  expect(kinds(agendaDay([make("flight", at("05:10"), at("07:30"))], DAY, quiet))).toEqual([
    "[early]", "flight",
  ]);
  expect(kinds(agendaDay([make("call", at("22:30"), at("23:00"))], DAY, quiet))).toEqual([
    "[night]", "call",
  ]);
  const both = [
    make("run", at("05:30"), at("06:00")),
    make("standup", at("09:00"), at("09:15")),
    make("call", at("23:00"), at("23:30")),
  ];
  expect(kinds(agendaDay(both, DAY, quiet))).toEqual([
    "[early]", "run", "[morning]", "standup", "[night]", "call",
  ]);
});

test("an event continuing from yesterday sits above the parts, unmarked", () => {
  const quiet = { ...options, canCreate: false };
  const flight = make("flight", at("22:00", "2026-03-09"), at("02:00"));
  const day = agendaDay([flight, make("standup", at("09:00"), at("09:15"))], DAY, quiet);
  expect(kinds(day)).toEqual(["flight", "standup"]);
  const first = day.entries[0];
  expect(first.kind === "event" && first.part).toBeNull();
  // Ending at midnight, an event belongs to its own day only.
  const late = make("late", at("23:00", "2026-03-09"), at("00:00"));
  expect(kinds(agendaDay([late], "2026-03-09", quiet))).toEqual(["[night]", "late"]);
});

test("agendaDay offers no gaps when nothing can be created", () => {
  const day = agendaDay([], DAY, { ...options, canCreate: false });
  expect(day.entries).toEqual([]);
  expect(day.empty).toBe(true);
  expect(agendaDay([], DAY, options).empty).toBe(false);
});

test("today's now line sits between events and yields to a live event", () => {
  const rows = [
    make("early", at("09:00"), at("10:00")),
    make("late", at("15:00"), at("16:00")),
  ];
  const today = { ...options, today: DAY, now: at("11:20"), canCreate: false };
  const day = agendaDay(rows, DAY, today);
  expect(day.isToday).toBe(true);
  expect(kinds(day)).toEqual(["[morning]", "early", "now", "[afternoon]", "late"]);
  const line = day.entries[2];
  expect(line.kind === "now" && line.at).toBe(at("11:20"));
  // An event starting at the very minute is live, so it marks the present.
  expect(kinds(agendaDay([make("on", at("11:20"), at("12:00"))], DAY, today))).toEqual(["on"]);
  // During an event its own tag marks the present: no line.
  expect(kinds(agendaDay(rows, DAY, { ...today, now: at("09:30") }))).toEqual([
    "[morning]", "early", "[afternoon]", "late",
  ]);
  // A declined event in progress does not hide the line.
  const declined = make("skip", at("11:00"), at("12:00"), { my_response: "declined" });
  expect(kinds(agendaDay([declined], DAY, today))).toEqual(["skip", "now"]);
  // Other days never get one.
  expect(kinds(agendaDay(rows, DAY, { ...today, today: "2026-03-09" }))).toEqual([
    "[morning]", "early", "[afternoon]", "late",
  ]);
});

test("agendaEventFacts reads live, past, response and join window", () => {
  const event = make("call", at("10:00"), at("11:00"), { my_response: "needsAction" });
  const facts = (now: number, e = event) => agendaEventFacts(e, DAY, now, DAY);
  expect(facts(at("10:15"))).toMatchObject({
    live: true,
    past: false,
    response: "Reply needed",
    joinable: true,
    minutes: 60,
    continues: false,
  });
  expect(facts(at("09:44")).joinable).toBe(false);
  expect(facts(at("09:45")).joinable).toBe(true);
  expect(facts(at("11:00"))).toMatchObject({ live: false, past: true, joinable: false });
  const declined = { ...event, my_response: "declined" as const };
  expect(facts(at("10:15"), declined)).toMatchObject({
    live: false,
    declined: true,
    response: "Declined",
    joinable: false,
  });
  expect(facts(at("10:15"), { ...event, my_response: "tentative" }).response).toBe("Maybe");
  expect(facts(at("10:15"), { ...event, my_response: "accepted" }).response).toBeNull();
});

test("agendaEventFacts clips overnight events and counts days of a trip", () => {
  const overnight = make("flight", at("22:00", "2026-03-09"), at("02:00"));
  expect(agendaEventFacts(overnight, DAY, at("12:00"), DAY)).toMatchObject({
    continues: true,
    minutes: 120,
  });
  const trip = allDay("trip", "2026-03-09", 3);
  expect(agendaEventFacts(trip, DAY, at("12:00"), DAY)).toMatchObject({
    span: 3,
    dayOfSpan: 2,
    past: false,
    minutes: 0,
    live: false,
  });
  expect(agendaEventFacts(trip, DAY, at("12:00"), "2026-03-11").past).toBe(true);
});

test("overlapping timed events group; touching and declined ones do not", () => {
  const quiet = { ...options, canCreate: false };
  const rows = [
    make("a", at("09:00"), at("10:00")),
    make("b", at("09:30"), at("10:30")),
    make("c", at("10:15"), at("11:00")),
    make("d", at("11:00"), at("12:00")),
    make("e", at("13:00"), at("14:00")),
    make("f", at("13:30"), at("14:00"), { my_response: "declined" }),
  ];
  const day = agendaDay(rows, DAY, quiet);
  expect(kinds(day)).toEqual(["[morning]", "{a b c}", "d", "[afternoon]", "e", "f"]);
  const group = day.entries[1];
  expect(group.kind === "overlap" && [group.start, group.end, group.count, group.host]).toEqual([
    at("09:00"), at("11:00"), 3, null,
  ]);
});

test("a long block hosts the events that happen during it", () => {
  const rows = [
    make("meeting", at("11:00"), at("11:45")),
    make("sitter", at("10:00"), at("14:00")),
    make("sync", at("13:00"), at("13:30")),
    make("skip", at("12:00"), at("12:30"), { my_response: "declined" }),
    make("nanny", at("14:00"), at("14:15")),
  ];
  const day = agendaDay(rows, DAY, { ...options, canCreate: false });
  // The declined event inside the span draws with the group but does not
  // count; touching the span's end, the nanny call stands alone.
  expect(kinds(day)).toEqual([
    "[morning]", "{sitter meeting skip sync}", "[afternoon]", "nanny",
  ]);
  const group = day.entries[1];
  expect(group.kind === "overlap" && [group.count, group.host]).toEqual([3, "sitter"]);
});

test("overlaps clip to the day, across midnight", () => {
  const quiet = { ...options, canCreate: false };
  const overnight = make("shift", at("20:00", "2026-03-09"), at("08:00"));
  const early = make("call", at("07:00"), at("07:30"));
  const day = agendaDay([overnight, early], DAY, quiet);
  expect(kinds(day)).toEqual(["{shift call}"]);
  const group = day.entries[0];
  expect(group.kind === "overlap" && [group.start, group.end, group.host, group.part]).toEqual([
    at("00:00"), at("08:00"), "shift", null,
  ]);
  // On the day it starts, the shift runs to midnight and overlaps nothing.
  expect(kinds(agendaDay([overnight], "2026-03-09", quiet))).toEqual(["shift"]);
});

test("agendaTimeline folds runs of empty days within a month and week, never today", () => {
  const events = [
    make("x", at("10:00", "2026-03-27"), at("11:00", "2026-03-27")),
    make("y", at("10:00", "2026-04-02"), at("11:00", "2026-04-02")),
  ];
  const { days, blocks } = agendaTimeline(events, {
    ...options,
    today: "2026-03-28",
    from: "2026-03-26",
    count: 10,
    max: "2026-04-03",
  });
  expect(days).toEqual([
    "2026-03-26", "2026-03-27", "2026-03-28", "2026-03-29", "2026-03-30",
    "2026-03-31", "2026-04-01", "2026-04-02", "2026-04-03",
  ]);
  expect(
    blocks.map((block) =>
      block.kind === "quiet"
        ? `${block.day}..${block.last}${block.newMonth ? " new" : ""}`
        : `${block.day}${block.newMonth ? " new" : ""}`,
    ),
  ).toEqual([
    "2026-03-26",
    "2026-03-27",
    "2026-03-28",
    // Sunday ends its week alone; Monday and Tuesday fold together.
    "2026-03-29",
    "2026-03-30..2026-03-31",
    "2026-04-01 new",
    "2026-04-02",
    "2026-04-03",
  ]);
  const quiet = blocks[4];
  expect(quiet.kind === "quiet" && !quiet.isPast && !quiet.weekend).toBe(true);
  const first = blocks[0];
  expect(first.kind === "day" && first.layout.isPast).toBe(true);
  const weekend = blocks.filter((b) => b.kind === "day" && b.layout.weekend).map((b) => b.day);
  expect(weekend).toEqual(["2026-03-28", "2026-03-29"]);
});

test("agendaTimeline never folds a weekend into weekdays", () => {
  // Thursday 2026-03-05 has an event; Friday through the next Wednesday
  // are empty.
  const { blocks } = agendaTimeline(
    [make("x", at("10:00", "2026-03-05"), at("11:00", "2026-03-05"))],
    { ...options, today: "2026-03-05", from: "2026-03-05", count: 7, max: "2026-12-31" },
  );
  expect(
    blocks.map((block) =>
      block.kind === "quiet"
        ? `${block.day}..${block.last}${block.weekend ? " weekend" : ""}`
        : block.day,
    ),
  ).toEqual(["2026-03-05", "2026-03-06", "2026-03-07..2026-03-08 weekend", "2026-03-09..2026-03-11"]);
});

test("agendaTimeline marks the first block and each new week, with the week's busy total", () => {
  const events = [
    // Monday of this week, before the first day shown: still in its total.
    make("mon", at("09:00", "2026-03-09"), at("11:00", "2026-03-09")),
    make("wed", at("09:00", "2026-03-11"), at("10:30", "2026-03-11")),
    make("declined", at("12:00", "2026-03-11"), at("13:00", "2026-03-11"), {
      my_response: "declined",
    }),
    make("next", at("09:00", "2026-03-17"), at("09:30", "2026-03-17")),
    make("later", at("09:00", "2026-03-24"), at("10:00", "2026-03-24")),
  ];
  const { blocks } = agendaTimeline(events, {
    ...options,
    today: "2026-03-10",
    from: "2026-03-11",
    count: 14,
    max: "2026-12-31",
  });
  const weeks = blocks.flatMap((block) => (block.week ? [[block.day, block.week]] : []));
  expect(weeks).toEqual([
    ["2026-03-11", { start: "2026-03-09", end: "2026-03-15", relative: "this", booked: 210 }],
    ["2026-03-16", { start: "2026-03-16", end: "2026-03-22", relative: "next", booked: 30 }],
    ["2026-03-23", { start: "2026-03-23", end: "2026-03-29", relative: null, booked: 60 }],
  ]);
});

test("overviewStrip merges each day's booked time and shares one window", () => {
  const strip = overviewStrip(
    [
      make("a", at("09:00"), at("10:00")),
      make("b", at("09:30"), at("11:00")),
      make("c", at("14:00"), at("14:30")),
      make("declined", at("16:00"), at("17:00"), { my_response: "declined" }),
      allDay("bday", DAY, 1),
      // A 5 AM flight on the next day widens every day's window.
      make("flight", at("05:15", "2026-03-11"), at("07:00", "2026-03-11")),
    ],
    { start: "2026-03-09", count: 14, today: DAY },
  );
  expect(strip.days).toHaveLength(14);
  expect(strip.from).toBe(5 * 60);
  expect(strip.to).toBe(22 * 60);
  const tuesday = strip.days[1];
  expect(tuesday).toMatchObject({ day: DAY, isToday: true, isPast: false, weekend: false });
  expect(tuesday.spans).toEqual([
    { start: 9 * 60, end: 11 * 60 },
    { start: 14 * 60, end: 14 * 60 + 30 },
  ]);
  expect(tuesday.booked).toBe(150);
  expect(tuesday.timed).toBe(3);
  expect(tuesday.allDay).toBe(1);
  expect(strip.days[0]).toMatchObject({ isPast: true, booked: 0, spans: [] });
  expect(strip.days.filter((day) => day.weekend).map((day) => day.day)).toEqual([
    "2026-03-14",
    "2026-03-15",
    "2026-03-21",
    "2026-03-22",
  ]);
});

test("overviewStrip clips an overnight event without stretching the window", () => {
  const strip = overviewStrip([make("red-eye", at("21:00"), at("06:30", "2026-03-11"))], {
    start: DAY,
    count: 2,
    today: DAY,
  });
  expect(strip.from).toBe(6 * 60);
  expect(strip.to).toBe(22 * 60);
  expect(strip.days[0].spans).toEqual([{ start: 21 * 60, end: 24 * 60 }]);
  expect(strip.days[1].spans).toEqual([{ start: 0, end: 6 * 60 + 30 }]);
});
