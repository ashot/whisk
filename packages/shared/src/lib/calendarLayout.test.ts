import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Calendar, CalendarEvent } from "./calendarTypes";
import {
  agendaDays,
  calendarAccounts,
  calendarAccountsKey,
  calendarView,
  dayLayout,
  dayRange,
  eventWriteProblem,
  eventWriteState,
  eventsByDay,
  findEvent,
  minuteOfDay,
  monthGrid,
  nextMeeting,
  sharedCalendarNames,
  unsavedEvent,
  weekDays,
} from "./calendarLayout";
import { addCalendarDays, eventsForDay, localDateTime } from "./calendar";

const zone = process.env.TZ;
beforeAll(() => {
  process.env.TZ = "America/New_York";
});
afterAll(() => {
  process.env.TZ = zone;
});

const at = (time: string, day = "2026-03-10") => localDateTime(day, time);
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
const cal = (google_id: string, extra: Partial<Calendar> = {}): Calendar => ({
  _id: google_id,
  account_id: "a",
  google_id,
  summary: google_id,
  access_role: "owner",
  updated_at: 1,
  ...extra,
});

test("calendarView keeps visible, live events from connected calendars, sorted", () => {
  const view = calendarView({
    accounts: { a: { calendar_enabled: true }, b: {} },
    calendars: {
      work: cal("work", { primary: true }),
      read: cal("read", { access_role: "reader" }),
      off: cal("off"),
      other: { ...cal("other"), account_id: "b" },
    },
    events: {
      late: make("late", at("15:00"), at("16:00")),
      early: make("early", at("09:00"), at("10:00")),
      gone: make("gone", at("09:00"), at("10:00"), { deleted: true }),
      hidden: make("hidden", at("09:00"), at("10:00"), { calendar_google_id: "off" }),
      copy: make("copy", at("09:00"), at("10:00"), { source_calendar: "read" }),
    },
    clientState: { calendar: { hiddenCalendars: ["a:off"] } },
  });
  expect(view.calendars.map((c) => c.google_id)).toEqual(["work", "off", "read"]);
  expect(view.visible.map((c) => c.google_id)).toEqual(["work", "read"]);
  expect(view.writable.map((c) => c.google_id)).toEqual(["work", "off"]);
  expect(view.events.map((e) => e._id)).toEqual(["early", "late"]);
});

test("week and month grids", () => {
  expect(weekDays("2026-03-11")).toEqual([
    "2026-03-08", "2026-03-09", "2026-03-10", "2026-03-11", "2026-03-12", "2026-03-13", "2026-03-14",
  ]);
  expect(weekDays("2026-03-08", 1)[0]).toBe("2026-03-02");
  const march = monthGrid("2026-03");
  expect(march[0][0]).toBe("2026-03-01");
  expect(march.at(-1)!.includes("2026-03-31")).toBe(true);
  expect(march).toHaveLength(5);
  const feb = monthGrid("2026-02", 1);
  expect(feb[0][0]).toBe("2026-01-26");
  expect(feb.every((week) => week.length === 7)).toBe(true);
});

test("eventsByDay spreads multi-day events and agenda lists each day", () => {
  const trip = make("trip", Date.UTC(2026, 2, 10), Date.UTC(2026, 2, 12), { all_day: true });
  const call = make("call", at("09:00", "2026-03-11"), at("09:30", "2026-03-11"));
  const days = eventsByDay([trip, call], ["2026-03-09", "2026-03-10", "2026-03-11", "2026-03-12"]);
  expect(days["2026-03-09"]).toEqual([]);
  expect(days["2026-03-10"].map((e) => e._id)).toEqual(["trip"]);
  expect(days["2026-03-11"].map((e) => e._id)).toEqual(["trip", "call"]);
  expect(days["2026-03-12"]).toEqual([]);
  expect(agendaDays([call], "2026-03-11", 2).map((d) => d.events.length)).toEqual([1, 0]);
});

test("eventsByDay buckets match eventsForDay per day on random events in two zones", () => {
  for (const tz of ["America/New_York", "Asia/Kolkata"]) {
    process.env.TZ = tz;
    // A small deterministic generator so a failure reproduces.
    let seed = 7;
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    const base = Date.UTC(2026, 2, 1);
    const HOUR = 3_600_000;
    const events: CalendarEvent[] = [];
    for (let i = 0; i < 600; i++) {
      const kind = rand();
      if (kind < 0.2) {
        const start = base + Math.floor(rand() * 40) * 24 * HOUR;
        const days = 1 + Math.floor(rand() * 4);
        events.push(make(`all${i}`, start, start + days * 24 * HOUR, { all_day: true }));
      } else {
        const start = base + Math.floor(rand() * 40 * 96) * 15 * 60_000;
        const length = kind < 0.3 ? Math.floor(rand() * 72) * HOUR : Math.floor(rand() * 12) * 15 * 60_000;
        events.push(
          make(`t${i}`, start, start + length, {
            status: rand() < 0.05 ? "cancelled" : "confirmed",
            deleted: rand() < 0.05 ? true : undefined,
          }),
        );
      }
    }
    const days = dayRange("2026-03-03", "2026-04-02"); // spans the US clock change
    const bucketed = eventsByDay(events, days);
    for (const day of days)
      expect(bucketed[day].map((e) => e._id)).toEqual(eventsForDay(events, day).map((e) => e._id));
    // Days out of order or apart get the same answer.
    const scattered = ["2026-03-20", "2026-03-08", addCalendarDays("2026-03-08", 10)];
    const some = eventsByDay(events, scattered);
    for (const day of scattered)
      expect(some[day].map((e) => e._id)).toEqual(eventsForDay(events, day).map((e) => e._id));
  }
  process.env.TZ = "America/New_York";
  // The reference answer (eventsForDay once per day) is the slow side here.
}, 30_000);

test("a zero-length event shows as a point on the day it starts", () => {
  const point = make("point", at("14:00"), at("14:00"));
  const midnight = make("midnight", at("00:00", "2026-03-11"), at("00:00", "2026-03-11"));
  const backwards = make("backwards", at("15:00"), at("14:00"));
  const events = [point, midnight, backwards];
  const days = ["2026-03-10", "2026-03-11"];
  const byDay = eventsByDay(events, days);
  expect(byDay["2026-03-10"].map((e) => e._id)).toEqual(["point"]);
  expect(byDay["2026-03-11"].map((e) => e._id)).toEqual(["midnight"]);
  for (const day of days)
    expect(eventsForDay(events, day).map((e) => e._id)).toEqual(byDay[day].map((e) => e._id));
  const { timed } = dayLayout([point, make("next", at("14:10"), at("15:00"))], "2026-03-10", 15);
  // Drawn 15 minutes tall, so it sits beside an event starting 10 minutes later.
  expect(timed.find((t) => t.event._id === "point")).toMatchObject({
    startMinute: 840,
    endMinute: 840,
    columns: 2,
  });
});

test("dayLayout puts overlapping events side by side", () => {
  const { allDay, timed } = dayLayout(
    [
      make("a", at("09:00"), at("10:00")),
      make("b", at("09:30"), at("10:30")),
      make("c", at("10:00"), at("11:00")),
      make("d", at("13:00"), at("13:05")),
      make("e", at("13:10"), at("14:00")),
      make("all", Date.UTC(2026, 2, 10), Date.UTC(2026, 2, 11), { all_day: true }),
      make("night", at("23:00", "2026-03-09"), at("01:00")),
    ],
    "2026-03-10",
  );
  expect(allDay.map((e) => e._id)).toEqual(["all"]);
  const by = Object.fromEntries(timed.map((t) => [t.event._id, t]));
  expect(by.night).toMatchObject({ startMinute: 0, endMinute: 60, continuesBefore: true, columns: 1 });
  expect(by.a).toMatchObject({ column: 0, columns: 2, startMinute: 540, endMinute: 600 });
  expect(by.b).toMatchObject({ column: 1, columns: 2 });
  // c starts as a ends, so it reuses column 0.
  expect(by.c).toMatchObject({ column: 0, columns: 2, span: 1 });
  // A 5 minute block draws 20 minutes tall, so it collides with e.
  expect(by.d).toMatchObject({ column: 0, columns: 2 });
  expect(by.e).toMatchObject({ column: 1, columns: 2 });
});

test("dayLayout lets a block widen into free columns", () => {
  const { timed } = dayLayout(
    [
      make("long", at("09:00"), at("12:00")),
      make("x", at("09:00"), at("09:30")),
      make("y", at("09:00"), at("09:30")),
      make("z", at("10:00"), at("11:00")),
    ],
    "2026-03-10",
  );
  const by = Object.fromEntries(timed.map((t) => [t.event._id, t]));
  expect(by.long).toMatchObject({ column: 0, columns: 3, span: 1 });
  expect(by.z).toMatchObject({ column: 1, span: 2 });
});

test("minuteOfDay reads wall clock time across the clock change", () => {
  // 2026-03-08 is the spring-forward day in New York.
  expect(minuteOfDay(localDateTime("2026-03-08", "04:00"), "2026-03-08")).toBe(240);
});

test("nextMeeting prefers what is on now until the next is close", () => {
  const now = at("10:10");
  const live = make("live", at("10:00"), at("11:00"));
  const soon = make("soon", at("10:30"), at("11:00"));
  const declined = make("declined", at("10:12"), at("10:40"), { my_response: "declined" });
  expect(nextMeeting([live, soon, declined], now)).toEqual({ event: live, live: true });
  expect(nextMeeting([live, soon], at("10:27"))).toEqual({ event: soon, live: false });
  expect(nextMeeting([soon], now)?.live).toBe(false);
  expect(nextMeeting([soon], now, 10 * 60_000)).toBeNull();
});

test("write state and lookup by client id", () => {
  const row = make("srv", 1, 2, { client_id: "event-1" });
  expect(findEvent({ srv: row }, "event-1")).toBe(row);
  expect(eventWriteState(row, {})).toBeNull();
  expect(eventWriteState(row, { "events:srv:summary": {} })).toBe("pending");
  expect(eventWriteState({ ...row, pending_outbound: "x" })).toBe("pending");
  expect(eventWriteState({ ...row, write_error: "no" }, { "events:srv": {} })).toBe("error");
});

test("eventWriteProblem tells a refused create, a refused change and Google's error apart", () => {
  const synced = make("srv", 1, 2, { client_id: "event-1" });
  expect(eventWriteProblem(synced)).toBeNull();
  // Google's own error on a synced row: the server queue can retry it.
  expect(eventWriteProblem({ ...synced, write_error: "Google is down" })).toBe("google");
  // A refused edit, reply or delete: already rolled back, only dismissable.
  expect(eventWriteProblem({ ...synced, write_error: "Only the organizer", write_refused: "change" })).toBe("refused");
  // A refused create lives only on this device: retry or discard.
  const local = make("event-2", 1, 2, { client_id: "event-2", write_error: "Bad calendar", write_refused: "create" });
  expect(eventWriteProblem(local)).toBe("unsaved");
  // A refused edit of a local row whose create went through (echo not here
  // yet) exists on Google: it is a refused change, never an unsaved create.
  const delivered = make("event-1", 1, 2, { client_id: "event-1", write_error: "Only the organizer", write_refused: "change" });
  expect(unsavedEvent(delivered)).toBe(false);
  expect(eventWriteProblem(delivered)).toBe("refused");
});

test("sharedCalendarNames finds names repeated across accounts", () => {
  const names = sharedCalendarNames([
    cal("a@x.com", { summary: "a@x.com" }),
    cal("p1", { summary: "Personal" }),
    cal("p2", { summary: "Personal", account_id: "b" }),
    cal("b@x.com", { summary: "b@x.com", account_id: "b" }),
  ]);
  expect([...names]).toEqual(["Personal"]);
});

test("the accounts digest holds its identity while only sync stamps change", () => {
  const accounts = {
    b: { provider: "google", calendar_enabled: true, last_synced_at: 1 },
    a: { provider: "demo", calendar_enabled: false, history_id: "1" },
  };
  const first = calendarAccounts(calendarAccountsKey(accounts));
  expect(first).toEqual({
    a: { provider: "demo", calendar_enabled: false },
    b: { provider: "google", calendar_enabled: true },
  });
  // A Gmail sync restamps the account docs: same key, same object.
  const restamped = {
    b: { ...accounts.b, last_synced_at: 2 },
    a: { ...accounts.a, history_id: "2" },
  };
  expect(calendarAccountsKey(restamped)).toBe(calendarAccountsKey(accounts));
  expect(calendarAccounts(calendarAccountsKey(restamped))).toBe(first);
  // Turning calendar access on is a real change.
  const enabled = { ...restamped, a: { ...restamped.a, calendar_enabled: true } };
  expect(calendarAccounts(calendarAccountsKey(enabled))).not.toBe(first);
  expect(calendarAccounts(calendarAccountsKey(undefined))).toEqual({});
});
