import { afterAll, beforeAll, expect, test } from "bun:test";
import type { CalendarEvent } from "./calendarTypes";
import { localDateTime, utcDayStamp } from "./calendar";
import {
  agendaDay,
  agendaEventFacts,
  agendaScale,
  agendaTimeline,
  dayPart,
  foldDeclined,
  overviewStrip,
  SCALE_FREE_CAP,
  SCALE_MIN_ROW,
  scaledGapOffset,
  scaledGapPick,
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

test("agendaScale lays the day on an hour scale, each hour once", () => {
  const day = agendaDay(
    [
      make("a", at("09:00"), at("10:00")),
      make("b", at("10:15"), at("10:45")),
      make("c", at("13:00"), at("14:30")),
      make("d", at("19:00"), at("19:30")),
    ],
    DAY,
    options,
  );
  expect(kinds(day)).toEqual(["[morning]", "a", "b", "gap", "[afternoon]", "c", "gap", "[evening]", "d"]);
  const slots = agendaScale(day.entries, DAY);
  const slot = (label: string) => slots.get(day.entries.find((entry) => name(entry) === label)!)!;
  const hours = (label: string) =>
    slot(label).ticks.map((tick) => new Date(tick.at).getHours());
  // The 15 free minutes before b have no gap row, so b carries them.
  expect(slot("a")).toMatchObject({ lead: 0, span: 60 });
  expect(slot("b")).toMatchObject({ lead: 15, span: 30 });
  expect(hours("a")).toEqual([9]);
  expect(hours("b")).toEqual([10]);
  expect(slot("b").ticks[0]).toMatchObject({ above: 15, fraction: null, free: true });
  // The gap from 10:45 to 1 PM holds 11 and noon, across free time.
  const gaps = day.entries.filter((entry) => entry.kind === "gap");
  const first = slots.get(gaps[0])!;
  expect(first.span).toBe(135);
  expect(first.ticks.map((tick) => new Date(tick.at).getHours())).toEqual([11, 12]);
  expect(first.ticks.every((tick) => tick.free && tick.fraction! > 0 && tick.fraction! < 1)).toBe(true);
  // Markers take no time and sit where the next entry begins.
  expect(slot("[afternoon]")).toMatchObject({ lead: 0, span: 0 });
  expect(hours("c")).toEqual([13, 14]);
  expect(slot("c").ticks[1].fraction).toBeCloseTo(60 / 90);
  // Every hour from 9 AM to 7 PM, exactly once. The 4.5 hours free from
  // 2:30 PM pass the cap, so 5 PM falls in its fold and 4 PM, right at
  // the fold, is left off its mark.
  const all = [...slots.values()].flatMap((entry) => entry.ticks.map((tick) => new Date(tick.at).getHours()));
  expect(all).toEqual([9, 10, 11, 12, 13, 14, 15, 18, 19]);
});

test("agendaScale times events beside a host from the group's start", () => {
  const day = agendaDay(
    [
      make("sitter", at("10:00"), at("14:00")),
      make("review", at("11:00"), at("11:45")),
      make("sync", at("13:00"), at("13:30")),
    ],
    DAY,
    { ...options, canCreate: false },
  );
  const group = day.entries.find((entry) => entry.kind === "overlap")!;
  const slots = agendaScale(day.entries, DAY);
  expect(slots.get(group)).toMatchObject({ lead: 0, span: 240 });
  expect(slots.get(group)!.ticks.map((tick) => tick.fraction)).toEqual([0, 0.25, 0.5, 0.75]);
  if (group.kind !== "overlap") throw new Error("expected an overlap");
  const [host, review, sync] = group.events.map((event) => slots.get(event)!);
  expect(host).toMatchObject({ lead: 0, span: 240, ticks: [], now: null, at: null });
  // At 11 AM the group runs now, a quarter of the way down.
  expect(agendaScale(day.entries, DAY, at("11:00")).get(group)!.now).toBe(0.25);
  // Each is placed from the group's top, so neither depends on the other.
  expect(review).toMatchObject({ lead: 0, span: 45, at: 60 });
  expect(sync).toMatchObject({ lead: 0, span: 30, at: 180 });
});

test("agendaScale nudges a card beside a host down only as far as it must", () => {
  const day = agendaDay(
    [
      make("sitter", at("10:00"), at("14:00")),
      make("call", at("11:00"), at("11:10")),
      make("ping", at("11:15"), at("11:30")),
    ],
    DAY,
    { ...options, canCreate: false },
  );
  const group = day.entries.find((entry) => entry.kind === "overlap")!;
  if (group.kind !== "overlap") throw new Error("expected an overlap");
  const slots = agendaScale(day.entries, DAY);
  const [, call, ping] = group.events.map((event) => slots.get(event)!);
  expect(call).toMatchObject({ at: 60, column: 0, columns: 1 });
  // The 10 minute call draws as tall as 30, so the ping waits for it.
  expect(ping).toMatchObject({ at: 90, column: 0, columns: 1 });
});

test("agendaScale puts events that run at once side by side, at their times", () => {
  const day = agendaDay(
    [
      make("therapy", at("15:00"), at("15:50")),
      make("pickup", at("15:30"), at("16:00")),
      make("call", at("15:55"), at("16:10")),
    ],
    DAY,
    { ...options, canCreate: false },
  );
  const group = day.entries.find((entry) => entry.kind === "overlap")!;
  if (group.kind !== "overlap") throw new Error("expected an overlap");
  expect(group.host).toBeNull();
  const slots = agendaScale(day.entries, DAY);
  expect(slots.get(group)).toMatchObject({ lead: 0, span: 70 });
  const [therapy, pickup, call] = group.events.map((event) => slots.get(event)!);
  expect(therapy).toMatchObject({ at: 0, span: 50, column: 0, columns: 2 });
  expect(pickup).toMatchObject({ at: 30, span: 30, column: 1, columns: 2 });
  // Therapy is over by 3:55, so the call takes its column, at its time.
  expect(call).toMatchObject({ at: 55, span: 15, column: 0, columns: 2 });
});

test("agendaScale folds a long free stretch at the cap and skips its hidden hours", () => {
  const day = agendaDay(
    [make("a", at("08:00"), at("09:00")), make("b", at("16:05"), at("17:00"))],
    DAY,
    options,
  );
  const slots = agendaScale(day.entries, DAY);
  const gap = day.entries.find((entry) => entry.kind === "gap")!;
  const slot = slots.get(gap)!;
  // 7h 5m free draws as three hours, folded in the middle.
  expect(slot.span).toBe(SCALE_FREE_CAP);
  expect(slot.folds).toEqual([{ above: null, fraction: 0.5, minutes: 425 - SCALE_FREE_CAP }]);
  // The first 90 minutes and the last 90 keep their hours; the rest fold.
  expect(slot.ticks.map((tick) => new Date(tick.at).getHours())).toEqual([9, 10, 15, 16]);
  expect(slot.ticks[1].fraction).toBeCloseTo(60 / 180);
  expect(slot.ticks[2].fraction).toBeCloseTo((180 - 65) / 180);
  // Free time no gap row shows folds the same way, in the lead.
  const quiet = agendaDay(
    [make("a", at("08:00"), at("09:00")), make("b", at("16:05"), at("17:00"))],
    DAY,
    { ...options, canCreate: false },
  );
  // The afternoon marker sits where b begins, so it carries the lead.
  const b = agendaScale(quiet.entries, DAY).get(
    quiet.entries.find((entry) => name(entry) === "[afternoon]")!,
  )!;
  expect(b.lead).toBe(SCALE_FREE_CAP);
  expect(b.folds).toEqual([{ above: 90, fraction: null, minutes: 245 }]);
  expect(b.ticks.map((tick) => tick.above)).toEqual([180, 120, 65, 5]);
});

test("agendaScale gives back a short row's extra height in the free time after it", () => {
  const day = agendaDay(
    [
      make("call", at("09:00"), at("09:15")),
      make("next", at("09:30"), at("10:00")),
      make("later", at("11:00"), at("12:00")),
    ],
    DAY,
    { ...options, canCreate: false },
  );
  const slots = agendaScale(day.entries, DAY);
  const slot = (label: string) => slots.get(day.entries.find((entry) => name(entry) === label)!)!;
  // The 15 minute call draws as 30, so it eats all 15 free minutes after
  // it and next starts right below it, at 9:30 on the scale.
  expect(slot("call")).toMatchObject({ lead: 0, span: SCALE_MIN_ROW });
  expect(slot("next")).toMatchObject({ lead: 0, span: 30 });
  // From there on every hour is where it belongs.
  expect(slot("later")).toMatchObject({ lead: 60, span: 60 });
  expect(slot("later").ticks.map((tick) => [tick.above, tick.fraction])).toEqual([
    [60, null],
    [null, 0],
  ]);
  // A gap gives back what it can and keeps its own floor, and the clicks
  // on it account for the minutes it left off.
  const busy = agendaDay(
    [make("call", at("09:00"), at("09:10")), make("next", at("10:00"), at("11:00"))],
    DAY,
    options,
  );
  const gap = agendaScale(busy.entries, DAY).get(busy.entries.find((entry) => entry.kind === "gap")!)!;
  expect(gap).toMatchObject({ lead: 0, span: 30, skip: 20 });
  expect(scaledGapPick(at("09:10"), at("10:00"), 0, gap.skip).start).toBe(at("09:30"));
  expect(scaledGapOffset(at("09:10"), at("10:00"), at("09:45"), gap.skip)).toBe(15);
});

test("scaledGapPick turns a click on the scale into a half hour at that time", () => {
  // 9:55 AM to 5 PM: 7h 5m, folded at the cap.
  const start = at("09:55");
  const end = at("17:00");
  // Near the top, the quarter hour under the pointer, never before the start.
  expect(scaledGapPick(start, end, 2)).toEqual({ start, end: start + 30 * 60_000 });
  expect(scaledGapPick(start, end, 40)).toEqual({ start: at("10:30"), end: at("11:00") });
  // Below the fold, counted back from the end.
  expect(scaledGapPick(start, end, 180 - 140 / 2)).toEqual({ start: at("15:45"), end: at("16:15") });
  // At the bottom it still fits, cut to the stretch.
  expect(scaledGapPick(start, end, 179)).toEqual({ start: at("16:45"), end });
  // A short stretch is linear.
  expect(scaledGapPick(at("14:00"), at("15:30"), 47)).toEqual({ start: at("14:45"), end: at("15:15") });
  // And the offset maps back.
  expect(scaledGapOffset(start, end, at("10:30"))).toBe(35);
  expect(scaledGapOffset(start, end, at("16:00"))).toBe(120);
  expect(scaledGapOffset(start, end, at("13:00"))).toBe(90);
});

test("foldDeclined lays a declined event over the one it starts during", () => {
  const day = agendaDay(
    [
      make("forest", at("15:30"), at("17:00")),
      make("qa", at("16:00"), at("16:30"), { my_response: "declined" }),
      make("dinner", at("17:00"), at("18:00")),
    ],
    DAY,
    { ...options, canCreate: false },
  );
  expect(kinds(day)).toEqual(["[afternoon]", "forest", "qa", "[evening]", "dinner"]);
  const entries = foldDeclined(day.entries);
  expect(entries.map(name)).toEqual(["[afternoon]", "{forest qa}", "[evening]", "dinner"]);
  const group = entries[1];
  expect(group).toMatchObject({ kind: "overlap", count: 1, host: "forest" });
  const slots = agendaScale(entries, DAY);
  expect(slots.get(group)).toMatchObject({ lead: 0, span: 90 });
  // The Q&A takes no time of its own, so 5 PM lands on dinner's top edge.
  const dinner = slots.get(entries[3])!;
  expect(dinner.lead).toBe(0);
  expect(dinner.ticks).toEqual([
    { at: at("17:00"), above: null, fraction: 0, free: false },
  ]);
  if (group.kind !== "overlap") throw new Error("expected an overlap");
  expect(slots.get(group.events[1])).toMatchObject({ at: 30, span: 30 });
  // Comfortable keeps the list as it is.
  expect(foldDeclined(day.entries.slice(2))).toEqual(day.entries.slice(2));
});

test("agendaScale leaves all-day events out and keeps the now line on the scale", () => {
  const today = "2026-03-10";
  const day = agendaDay(
    [allDay("trip", today, 1), make("a", at("09:00"), at("09:30")), make("b", at("15:00"), at("16:00"))],
    today,
    { now: at("11:10"), today, canCreate: false },
  );
  const slots = agendaScale(day.entries, today);
  expect([...slots.keys()].map(name)).toEqual(["[morning]", "a", "now", "[afternoon]", "b"]);
  const now = slots.get(day.entries.find((entry) => entry.kind === "now")!)!;
  expect(now.lead).toBe(100);
  expect(now.ticks.map((tick) => tick.above)).toEqual([70, 10]);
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
