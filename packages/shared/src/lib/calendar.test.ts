import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  addCalendarDays,
  bookedMinutes,
  calendarGuests,
  calendarKey,
  calendarPreferences,
  calendarVisible,
  defaultEventTime,
  editableEvent,
  eventOnDay,
  eventRelative,
  eventsForDay,
  freeSlots,
  localDateTime,
  localDayKey,
  localDayStart,
  locationLabel,
  meetingProvider,
  safeCalendarUrl,
  utcDayStamp,
  withoutCopies,
} from "./calendar";
import type { Calendar, CalendarEvent } from "./calendarTypes";

const oldZone = process.env.TZ;
beforeAll(() => {
  process.env.TZ = "America/New_York";
});
afterAll(() => {
  process.env.TZ = oldZone;
});
const calendar: Calendar = {
  _id: "c",
  account_id: "a",
  google_id: "work",
  summary: "Work",
  access_role: "owner",
  updated_at: 1,
};
const event = (
  start: number,
  end: number,
  extra: Partial<CalendarEvent> = {},
): CalendarEvent => ({
  _id: "e",
  account_id: "a",
  calendar_google_id: "work",
  google_id: "e",
  summary: "Review",
  start,
  end,
  all_day: false,
  status: "confirmed",
  attendees: [],
  updated_at: 1,
  ...extra,
});
const at = (time: string, day = "2026-09-04") => localDateTime(day, time);

describe("calendar date boundaries", () => {
  test("moves by local dates across 23- and 25-hour days", () => {
    expect(addCalendarDays("2026-03-08", 1)).toBe("2026-03-09");
    expect(localDayStart("2026-03-09") - localDayStart("2026-03-08")).toBe(
      23 * 3600000,
    );
    expect(localDayStart("2026-11-02") - localDayStart("2026-11-01")).toBe(
      25 * 3600000,
    );
    expect(addCalendarDays("2026-12-31", 1)).toBe("2027-01-01");
  });
  test("rejects nonexistent dates and spring-forward wall times", () => {
    expect(Number.isNaN(utcDayStamp("2026-02-30"))).toBe(true);
    expect(Number.isNaN(localDateTime("2026-03-08", "02:30"))).toBe(true);
    expect(Number.isNaN(localDateTime("2026-09-04", "24:00"))).toBe(true);
    expect(localDayKey(localDateTime("2026-11-01", "01:30"))).toBe(
      "2026-11-01",
    );
  });
  test("all-day events keep their calendar date west of UTC and exclusive end", () => {
    const row = event(utcDayStamp("2026-09-04"), utcDayStamp("2026-09-06"), {
      all_day: true,
    });
    expect(eventOnDay(row, "2026-09-03")).toBe(false);
    expect(eventOnDay(row, "2026-09-04")).toBe(true);
    expect(eventOnDay(row, "2026-09-05")).toBe(true);
    expect(eventOnDay(row, "2026-09-06")).toBe(false);
  });
  test("overnight events occur on both days but midnight ends only once", () => {
    const row = event(at("23:30"), at("00:30", "2026-09-05"));
    expect(eventOnDay(row, "2026-09-04")).toBe(true);
    expect(eventOnDay(row, "2026-09-05")).toBe(true);
    expect(
      eventOnDay({ ...row, end: localDayStart("2026-09-05") }, "2026-09-05"),
    ).toBe(false);
  });
});

describe("calendar feed and creation", () => {
  test("merges accounts chronologically with all-day entries first", () => {
    const rows = [
      event(at("14:00"), at("15:00")),
      event(at("09:00"), at("10:00"), { _id: "other", account_id: "b" }),
      event(utcDayStamp("2026-09-04"), utcDayStamp("2026-09-05"), {
        _id: "day",
        all_day: true,
      }),
    ];
    expect(eventsForDay(rows, "2026-09-04").map((row) => row._id)).toEqual([
      "day",
      "other",
      "e",
    ]);
  });
  test("overlaps merge into busy time, declined and cancelled events do not", () => {
    const rows = [
      event(at("10:00"), at("12:00")),
      event(at("11:00"), at("13:00")),
      event(at("15:00"), at("17:00"), { my_response: "declined" }),
      event(at("09:00"), at("10:00"), { status: "cancelled" }),
    ];
    expect(freeSlots(rows, "2026-09-04", at("08:00"))).toEqual([
      { start: at("09:00"), end: at("10:00") },
      { start: at("13:00"), end: at("18:00") },
    ]);
  });
  test("today creation starts ahead of now and never crosses the chosen gap", () => {
    const rows = [event(at("10:15"), at("12:00"))];
    expect(defaultEventTime("2026-09-04", rows, at("09:47"))).toEqual({
      start: at("10:00"),
      end: at("10:15"),
    });
    expect(defaultEventTime("2026-09-04", [], at("23:45")).start).toBe(
      localDayStart("2026-09-05"),
    );
  });
  test("calendar identities remain account-specific and explicit visibility overrides Google", () => {
    expect(calendarKey("a", "work")).not.toBe(calendarKey("b", "work"));
    expect(calendarVisible({ ...calendar, selected: false }, {})).toBe(false);
    expect(
      calendarVisible(
        { ...calendar, selected: false },
        { hiddenCalendars: [] },
      ),
    ).toBe(true);
    expect(calendarVisible(calendar, { hiddenCalendars: ["a:work"] })).toBe(
      false,
    );
    expect(
      calendarPreferences({ hiddenCalendars: [4, "a:work"] }).hiddenCalendars,
    ).toEqual(["a:work"]);
  });
  test("editing requires organizer ownership and writer access; occurrences of a series are editable", () => {
    const own = event(at("10:00"), at("11:00"), {
      organizer: { email: "me", self: true },
    });
    expect(editableEvent(own, calendar)).toBe(true);
    expect(editableEvent({ ...own, recurring: true }, calendar)).toBe(false);
    expect(
      editableEvent({ ...own, recurring_event_id: "series" }, calendar),
    ).toBe(true);
    expect(editableEvent(own, { ...calendar, access_role: "reader" })).toBe(
      false,
    );
    expect(
      editableEvent({ ...own, organizer: { email: "other" } }, calendar),
    ).toBe(false);
  });
  test("guest parsing and links reject unsafe or ambiguous input", () => {
    expect(
      calendarGuests("Ada@example.com; ada@example.com\nben@example.com"),
    ).toEqual(["ada@example.com", "ben@example.com"]);
    expect(calendarGuests("not an address")).toBe(null);
    expect(safeCalendarUrl("javascript:alert(1)")).toBe(null);
    expect(safeCalendarUrl("https://user:pass@example.com")).toBe(null);
    expect(safeCalendarUrl("https://meet.google.com/abc-defg-hij")).toBe(
      "https://meet.google.com/abc-defg-hij",
    );
  });
});

describe("calendar labels", () => {
  test("names the meeting product behind a join link", () => {
    expect(meetingProvider("https://meet.google.com/abc-defg-hij")).toBe("Google Meet");
    expect(meetingProvider("https://acme.zoom.us/j/123")).toBe("Zoom");
    expect(meetingProvider("https://teams.microsoft.com/l/meetup-join/x")).toBe("Teams");
    expect(meetingProvider("https://notzoom.us.evil.com/j/1")).toBeNull();
    expect(meetingProvider("https://example.com/call")).toBeNull();
    expect(meetingProvider(undefined)).toBeNull();
    expect(locationLabel("https://meet.google.com/abc-defg-hij")).toBe("Google Meet");
    expect(locationLabel("https://www.example.com/room/4")).toBe("example.com");
    expect(locationLabel("  Room 4B ")).toBe("Room 4B");
    expect(locationLabel(undefined)).toBe("");
  });
  test("says where an event sits relative to now", () => {
    const now = at("10:00");
    expect(eventRelative(event(at("10:25"), at("11:00")), now)).toBe("In 25m");
    expect(eventRelative(event(at("11:40"), at("13:00")), now)).toBe("In 1h 40m");
    expect(eventRelative(event(at("14:40"), at("15:00")), now)).toBe("In 5h");
    expect(eventRelative(event(at("09:30"), at("10:45")), now)).toBe("Now · 45m left");
    expect(eventRelative(event(at("08:00"), at("09:00")), now)).toBe("Ended");
    expect(eventRelative(event(at("09:00", "2026-09-05"), at("10:00", "2026-09-05")), now)).toBe("Tomorrow");
    expect(eventRelative(event(at("11:00", "2026-09-05"), at("12:00", "2026-09-05")), now)).toBe("Tomorrow");
    expect(eventRelative(event(at("11:00", "2026-09-08"), at("12:00", "2026-09-08")), now)).toBe("In 4 days");
    expect(eventRelative(event(utcDayStamp("2026-09-04"), utcDayStamp("2026-09-05"), { all_day: true }), now)).toBeNull();
  });
  test("counts booked time once across overlaps and skips declined and all-day events", () => {
    const rows = [
      event(at("09:00"), at("10:00"), { _id: "a" }),
      event(at("09:30"), at("10:30"), { _id: "b" }),
      event(at("12:00"), at("12:15"), { _id: "c" }),
      event(at("13:00"), at("15:00"), { _id: "d", my_response: "declined" }),
      event(utcDayStamp("2026-09-04"), utcDayStamp("2026-09-05"), { _id: "e", all_day: true }),
      event(at("23:00"), at("01:00", "2026-09-05"), { _id: "f" }),
    ];
    expect(bookedMinutes(rows, "2026-09-04")).toBe(90 + 15 + 60);
    expect(bookedMinutes(rows, "2026-09-05")).toBe(60);
  });
  test("hides a linked copy only while its original calendar is connected", () => {
    const personal: Calendar = { ...calendar, _id: "p", account_id: "b", google_id: "me@personal.com" };
    const copy = event(at("17:30"), at("18:45"), { _id: "busy", summary: "Busy", source_calendar: "me@personal.com" });
    const own = event(at("09:00"), at("10:00"), { _id: "own" });
    expect(withoutCopies([copy, own], [calendar, personal]).map((e) => e._id)).toEqual(["own"]);
    expect(withoutCopies([copy, own], [calendar]).map((e) => e._id)).toEqual(["busy", "own"]);
    expect(withoutCopies([copy], [calendar, { ...personal, deleted: true }])).toEqual([copy]);
  });
});
