import { afterAll, beforeAll, expect, test } from "bun:test";
import {
  calendarEditPatch,
  eventFormSubmission,
  eventFormValues,
  formLength,
  calendarFormSchedule,
  moveFormStart,
  setFormAllDay,
  type CalendarFormValues,
} from "./calendarForm";
import type {
  CalendarEvent,
  CalendarEventInput,
} from "./calendarTypes";

const zone = process.env.TZ;
beforeAll(() => {
  process.env.TZ = "America/New_York";
});
afterAll(() => {
  process.env.TZ = zone;
});
const form: CalendarFormValues = {
  title: "Review",
  allDay: false,
  startDay: "2026-11-01",
  endDay: "2026-11-01",
  startTime: "01:30",
  endTime: "02:30",
  guests: "",
  location: "",
  notes: "",
};
const event: CalendarEvent = {
  _id: "e",
  account_id: "a",
  calendar_google_id: "work",
  google_id: "e",
  summary: "Review",
  start: Date.parse("2026-11-01T01:30:15-05:00"),
  end: Date.parse("2026-11-01T02:30:15-05:00"),
  all_day: false,
  status: "confirmed",
  attendees: [],
  updated_at: 1,
};
const payload: CalendarEventInput = {
  account_id: "a",
  calendar_google_id: "work",
  summary: "Renamed",
  start: event.start,
  end: event.end,
  all_day: false,
  location: "",
  description: "",
  attendees: [],
};

test("title-only edits preserve repeated-hour offsets and seconds", () => {
  const changed = { ...form, title: "Renamed" };
  expect(calendarFormSchedule(changed, form, event)).toEqual({
    start: event.start,
    end: event.end,
    all_day: false,
  });
  expect(calendarEditPatch(changed, form, payload)).toEqual({
    summary: "Renamed",
  });
});
test("untouched fields do not overwrite remote changes received while editing", () => {
  const changed = { ...form, notes: "A note" };
  const latest = {
    ...event,
    start: event.start + 3600000,
    end: event.end + 3600000,
  };
  expect(calendarFormSchedule(changed, form, latest).start).toBe(latest.start);
  expect(
    calendarEditPatch(changed, form, { ...payload, description: "A note" }),
  ).toEqual({ description: "A note" });
});
test("changing one schedule boundary leaves the other exact", () => {
  const changed = { ...form, endTime: "03:00" };
  const schedule = calendarFormSchedule(changed, form, event);
  expect(schedule.start).toBe(event.start);
  expect(schedule.end).toBe(Date.parse("2026-11-01T03:00:00-05:00"));
  expect(calendarEditPatch(changed, form, { ...payload, ...schedule })).toEqual(
    { end: schedule.end },
  );
});
test("all-day conversion uses inclusive dates and changed guests remain explicit", () => {
  const changed = { ...form, allDay: true, guests: "ada@example.com" };
  const schedule = calendarFormSchedule(changed, form, event);
  expect(schedule).toEqual({
    start: Date.UTC(2026, 10, 1),
    end: Date.UTC(2026, 10, 2),
    all_day: true,
  });
  expect(
    calendarEditPatch(changed, form, {
      ...payload,
      ...schedule,
      attendees: ["ada@example.com"],
    }),
  ).toEqual({ ...schedule, attendees: ["ada@example.com"] });
});

test("moving the start keeps the event's length", () => {
  const timed = { ...form, startTime: "16:00", endTime: "16:30" };
  expect(moveFormStart(timed, { startDay: timed.startDay, startTime: "17:15" })).toMatchObject({
    startTime: "17:15",
    endDay: "2026-11-01",
    endTime: "17:45",
  });
  expect(moveFormStart(timed, { startDay: timed.startDay, startTime: "23:45" })).toMatchObject({
    endDay: "2026-11-02",
    endTime: "00:15",
  });
  expect(moveFormStart(timed, { startDay: "2026-11-04" })).toMatchObject({
    startDay: "2026-11-04",
    endDay: "2026-11-04",
    endTime: "16:30",
  });
  const allDay = { ...form, allDay: true, startDay: "2026-11-01", endDay: "2026-11-03" };
  expect(moveFormStart(allDay, { startDay: "2026-11-10" })).toMatchObject({
    startDay: "2026-11-10",
    endDay: "2026-11-12",
  });
  const broken = { ...timed, endTime: "15:00" };
  expect(moveFormStart(broken, { startDay: timed.startDay, startTime: "17:00" }).endTime).toBe("15:00");
  // Mid-typing the start is blank; the remembered length still applies.
  const typing = { ...timed, startTime: "" };
  expect(moveFormStart(typing, { startDay: timed.startDay, startTime: "17:15" }, 30 * 60_000).endTime).toBe("17:45");
});

test("eventFormValues opens an event as the form shows it", () => {
  const allDay = {
    ...event,
    all_day: true,
    start: Date.UTC(2026, 10, 2),
    end: Date.UTC(2026, 10, 4),
    attendees: [
      { email: "me@x.com", self: true },
      { email: "ann@x.com" },
    ],
  };
  const values = eventFormValues(allDay.start, allDay.end, allDay);
  expect(values).toMatchObject({
    calendar: "a:work",
    allDay: true,
    startDay: "2026-11-02",
    endDay: "2026-11-03",
    guests: "ann@x.com",
  });
  const blank = eventFormValues(event.start, event.end, undefined, [
    { account_id: "b", google_id: "home" },
  ]);
  expect(blank).toMatchObject({ title: "", calendar: "b:home", startTime: "01:30" });
});

test("turning All day off on an all-day event gives an hour from 9 on its first day", () => {
  const allDay = {
    ...event,
    all_day: true,
    start: Date.UTC(2026, 11, 22),
    end: Date.UTC(2026, 11, 24),
  };
  const values = eventFormValues(allDay.start, allDay.end, allDay);
  const timed = setFormAllDay(values, false);
  expect(timed).toMatchObject({
    allDay: false,
    startDay: "2026-12-22",
    startTime: "09:00",
    endDay: "2026-12-22",
    endTime: "10:00",
  });
  expect(formLength(timed)).toBe(60 * 60_000);
  // A timed event switched to all day and back keeps its own length.
  const half = { ...form, startTime: "14:00", endTime: "14:30" };
  const back = setFormAllDay(setFormAllDay(half, true), false);
  expect(back).toMatchObject({ startTime: "14:00", endTime: "14:30", endDay: half.startDay });
  // Times that cross midnight fall back to an hour.
  const late = { ...form, allDay: true, startTime: "23:30", endTime: "00:30" };
  expect(setFormAllDay(late, false)).toMatchObject({ endDay: "2026-11-02", endTime: "00:30" });
});

test("eventFormSubmission validates and builds the create payload and edit patch", () => {
  const calendars = [{ account_id: "a", google_id: "work" }];
  const initial = eventFormValues(event.start, event.end, event, calendars);
  expect(eventFormSubmission({ ...initial, title: " " }, initial, calendars, event)).toEqual({
    ok: false,
    error: "Give this event a title.",
  });
  expect(eventFormSubmission({ ...initial, guests: "nope" }, initial, calendars, event).ok).toBe(false);
  expect(eventFormSubmission({ ...initial, calendar: "z:gone" }, initial, calendars, event).ok).toBe(false);
  const late = { ...initial, endTime: "01:00" };
  expect(eventFormSubmission(late, initial, calendars, event)).toEqual({
    ok: false,
    error: "The event must end after it starts.",
  });
  const renamed = eventFormSubmission({ ...initial, title: " Renamed " }, initial, calendars, event);
  expect(renamed.ok && renamed.patch).toEqual({ summary: "Renamed" });
  expect(renamed.ok && renamed.payload).toEqual(payload);
});

test("a zero-length event saves after an edit that leaves its times alone", () => {
  const calendars = [{ account_id: "a", google_id: "work" }];
  const deadline = { ...event, end: event.start };
  const initial = eventFormValues(deadline.start, deadline.end, deadline, calendars);
  const renamed = eventFormSubmission({ ...initial, title: "Due" }, initial, calendars, deadline);
  expect(renamed.ok && renamed.patch).toEqual({ summary: "Due" });
  expect(renamed.ok && renamed.payload).toMatchObject({ start: deadline.start, end: deadline.start });
  // A zero length the person set by hand is still refused.
  const zeroed = { ...initial, startTime: "03:00", endTime: "03:00" };
  expect(eventFormSubmission(zeroed, initial, calendars, deadline)).toEqual({
    ok: false,
    error: "The event must end after it starts.",
  });
});
