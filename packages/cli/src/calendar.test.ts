import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Calendar, CalendarEvent } from "@mail/shared/src/lib/calendarTypes";
import { dayKey, eventInput, eventPatch, findEvent, pickCalendar, repeatRule, rsvpResponse } from "./calendar";
const calendar: Calendar = {
  _id: "c",
  account_id: "a",
  google_id: "work",
  summary: "Work",
  access_role: "owner",
  primary: true,
  updated_at: 1,
};
const zone = process.env.TZ;
beforeAll(() => {
  process.env.TZ = "America/New_York";
});
afterAll(() => {
  process.env.TZ = zone;
});
test("calendar writes choose primary but never guess through ambiguity", () => {
  expect(pickCalendar([calendar], "a")).toBe(calendar);
  expect(() =>
    pickCalendar([{ ...calendar, access_role: "reader" }], "a"),
  ).toThrow("No writable");
  expect(() => pickCalendar([calendar], "b")).toThrow();
  expect(() =>
    pickCalendar([calendar, { ...calendar, _id: "other" }], "a", "Work"),
  ).toThrow("Choose");
  expect(pickCalendar([calendar], "a", "work")).toBe(calendar);
});
test("timed defaults and explicit ISO offsets", () => {
  const input = eventInput(" Review ", calendar, {
    start: "2026-09-05T09:00",
    guests: "ada@example.com, ADA@example.com",
  });
  expect(input.summary).toBe("Review");
  expect(input.end - input.start).toBe(30 * 60_000);
  expect(input.attendees).toEqual(["ada@example.com"]);
  expect(
    eventInput("Review", calendar, {
      start: "2026-09-05T09:00-04:00",
      duration: "2h",
    }).start,
  ).toBe(input.start);
});
test("all-day dates use UTC boundaries and exclusive end across DST", () => {
  const input = eventInput("Away", calendar, {
    start: "2026-03-08",
    end: "2026-03-10",
    allDay: true,
  });
  expect(input.start).toBe(Date.UTC(2026, 2, 8));
  expect(input.end).toBe(Date.UTC(2026, 2, 10));
  expect(
    eventInput("Away", calendar, { start: "2026-03-08", allDay: true }).end,
  ).toBe(Date.UTC(2026, 2, 9));
});
test("invalid dates, missing hours, invalid guests and conflicting flags fail before writes", () => {
  for (const start of [
    "2026-02-30",
    "2026-03-08T02:30",
    "2026-09-05T25:00Z",
    "garbage",
    "2026-09-05T00:99Z",
  ])
    expect(() => eventInput("Review", calendar, { start })).toThrow();
  for (const options of [
    { duration: "0m" },
    { duration: "1.5h" },
    { end: "2026-09-04" },
    { guests: "not-an-email" },
    { allDay: true, duration: "2h" },
    { duration: "2h", end: "2026-09-06" },
  ])
    expect(() =>
      eventInput("Review", calendar, { start: "2026-09-05", ...options }),
    ).toThrow();
  expect(() => eventInput(" ", calendar, { start: "tomorrow" })).toThrow();
});

test("natural-language calendar dates reject nonexistent wall times", () => {
  const now = new Date("2026-03-07T12:00:00-05:00").getTime();
  for (const start of [
    "tomorrow 2:30am",
    "sun 2:30am",
    "2:30am",
    "on 2026-03-08T02:30",
    "at 2026-03-08T02:30",
    "on on 2026-03-08T02:30",
    "on 2026-02-30",
  ])
    expect(() => eventInput("DST", calendar, { start }, now)).toThrow(
      "Use valid dates",
    );
  expect(() =>
    eventInput(
      "DST",
      calendar,
      { start: "tomorrow 1am", end: "tomorrow 2:30am" },
      now,
    ),
  ).toThrow("Use valid dates");
  expect(
    eventInput("DST", calendar, { start: "tomorrow 3:30am" }, now).start,
  ).toBe(Date.parse("2026-03-08T03:30:00-04:00"));
  expect(eventInput("DST", calendar, { start: "24h" }, now).start).toBe(
    now + 86400000,
  );
});

const event: CalendarEvent = {
  _id: "e1",
  account_id: "a",
  calendar_google_id: "work",
  google_id: "g1",
  summary: "Review",
  start: Date.parse("2026-09-05T09:00:00-04:00"),
  end: Date.parse("2026-09-05T10:00:00-04:00"),
  all_day: false,
  status: "confirmed",
  attendees: [
    { email: "me@example.com", self: true, organizer: true },
    { email: "Ada@example.com", response_status: "accepted" },
  ],
  updated_at: 1,
};

test("edits send only what changed and keep the length when moving", () => {
  expect(eventPatch(event, { title: " Retro " })).toEqual({ summary: "Retro" });
  const moved = eventPatch(event, { start: "2026-09-06T14:00" });
  expect(moved).toEqual({
    start: Date.parse("2026-09-06T14:00:00-04:00"),
    end: Date.parse("2026-09-06T15:00:00-04:00"),
    all_day: false,
  });
  expect(eventPatch(event, { duration: "2h" }).end).toBe(event.start + 7_200_000);
  expect(eventPatch(event, { location: "", notes: "Agenda" })).toEqual({ location: "", description: "Agenda" });
});

test("edits switch between all-day and timed only with a new start", () => {
  expect(() => eventPatch(event, { allDay: true })).toThrow("Give --start");
  expect(eventPatch(event, { allDay: true, start: "2026-09-07" })).toEqual({
    start: Date.UTC(2026, 8, 7),
    end: Date.UTC(2026, 8, 8),
    all_day: true,
  });
  const allDay = { ...event, all_day: true, start: Date.UTC(2026, 8, 7), end: Date.UTC(2026, 8, 9) };
  expect(eventPatch(allDay, { start: "2026-09-10" }).end).toBe(Date.UTC(2026, 8, 12));
  expect(() => eventPatch(allDay, { timed: true })).toThrow("Give --start");
  expect(eventPatch(allDay, { timed: true, start: "2026-09-10T09:00" }).all_day).toBe(false);
});

test("guest edits add, remove or replace, and nothing to change fails", () => {
  expect(eventPatch(event, { addGuests: "bo@example.com", removeGuests: "ada@example.com" }).attendees).toEqual([
    "me@example.com",
    "bo@example.com",
  ]);
  expect(eventPatch(event, { guests: "" }).attendees).toEqual([]);
  expect(() => eventPatch(event, { guests: "x@example.com", addGuests: "y@example.com" })).toThrow();
  expect(() => eventPatch(event, {})).toThrow("Nothing to change");
  expect(() => eventPatch(event, { title: " " })).toThrow();
  expect(() => eventPatch(event, { end: "2026-09-05T08:00" })).toThrow("Use valid dates");
});

test("rsvp answers, day keys and event lookup", () => {
  expect(rsvpResponse("YES")).toBe("accepted");
  expect(rsvpResponse("maybe")).toBe("tentative");
  expect(rsvpResponse("no")).toBe("declined");
  expect(() => rsvpResponse("sure")).toThrow();
  const now = Date.parse("2026-09-05T12:00:00-04:00");
  expect(dayKey("today", now)).toBe("2026-09-05");
  expect(dayKey("tomorrow", now)).toBe("2026-09-06");
  expect(dayKey("2026-12-01", now)).toBe("2026-12-01");
  expect(() => dayKey("2026-02-30", now)).toThrow();
  expect(() => dayKey("someday", now)).toThrow();
  expect(findEvent([event], "g1")).toBe(event);
  expect(findEvent([event], "e1")).toBe(event);
  expect(() => findEvent([event, { ...event, _id: "e2", account_id: "b" }], "g1")).toThrow("--account");
  expect(() => findEvent([event], "nope")).toThrow("No event");
});

test("repeat flags become one RRULE, checked against the start", () => {
  const monday = { start: Date.parse("2026-12-21T09:00:00-05:00"), all_day: false };
  expect(repeatRule({}, monday)).toBeUndefined();
  expect(repeatRule({ repeat: "weekly" }, monday)).toBe("RRULE:FREQ=WEEKLY");
  expect(repeatRule({ on: "mo,we,fri" }, monday)).toBe("RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR");
  expect(repeatRule({ repeat: "weekdays", count: "10" }, monday)).toBe("RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;COUNT=10");
  expect(repeatRule({ repeat: "monthly", every: "2" }, monday)).toBe("RRULE:FREQ=MONTHLY;INTERVAL=2");
  expect(repeatRule({ repeat: "daily", until: "2027-01-05" }, monday)).toBe("RRULE:FREQ=DAILY;UNTIL=20270106T045959Z");
  expect(repeatRule({ repeat: "yearly", until: "2030-12-21" }, { start: Date.UTC(2026, 11, 21), all_day: true })).toBe("RRULE:FREQ=YEARLY;UNTIL=20301221");
  expect(repeatRule({ rrule: "FREQ=DAILY;COUNT=3" }, monday)).toBe("RRULE:FREQ=DAILY;COUNT=3");
  expect(() => repeatRule({ on: "tu" }, monday)).toThrow("start on one of the repeat days");
  expect(() => repeatRule({ repeat: "hourly" }, monday)).toThrow("--repeat");
  expect(() => repeatRule({ repeat: "monthly", on: "mo" }, monday)).toThrow("--on goes with");
  expect(() => repeatRule({ repeat: "daily", until: "2026-12-01" }, monday)).toThrow("on or after the start");
  expect(() => repeatRule({ repeat: "daily", until: "2027-01-01", count: "3" }, monday)).toThrow("not both");
  expect(() => repeatRule({ rrule: "FREQ=DAILY", repeat: "daily" }, monday)).toThrow("--rrule alone");
  expect(() => repeatRule({ repeat: "daily", every: "0" }, monday)).toThrow("--every");
});
