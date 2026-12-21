import { afterAll, beforeAll, expect, test } from "bun:test";
import { localDateTime, utcDayStamp } from "./calendar";
import { parseQuickEvent } from "./calendarQuickAdd";

const zone = process.env.TZ;
beforeAll(() => {
  process.env.TZ = "America/New_York";
});
afterAll(() => {
  process.env.TZ = zone;
});

// Monday, December 21 2026, 11:30 AM.
const now = () => localDateTime("2026-12-21", "11:30");
const at = (day: string, time: string) => localDateTime(day, time);
const parse = (text: string) => parseQuickEvent(text, now())!;
const when = (text: string) => {
  const event = parse(text);
  return { start: event.start, end: event.end };
};

test("a title, a day, a time and a place", () => {
  expect(parse("Lunch with Sam at Tartine tomorrow 1pm")).toMatchObject({
    summary: "Lunch with Sam",
    location: "Tartine",
    start: at("2026-12-22", "13:00"),
    end: at("2026-12-22", "14:30"),
    all_day: false,
  });
});

test("ranges, in their many forms", () => {
  expect(when("standup mon 9:30-9:45")).toEqual({
    start: at("2026-12-21", "09:30"),
    end: at("2026-12-21", "09:45"),
  });
  expect(when("Review fri 11-1pm")).toEqual({
    start: at("2026-12-25", "11:00"),
    end: at("2026-12-25", "13:00"),
  });
  expect(when("Workshop tomorrow from 2 to 4")).toEqual({
    start: at("2026-12-22", "14:00"),
    end: at("2026-12-22", "16:00"),
  });
  expect(when("Focus tomorrow noon to 2")).toEqual({
    start: at("2026-12-22", "12:00"),
    end: at("2026-12-22", "14:00"),
  });
});

test("a length, guests and the default length by kind", () => {
  expect(parse("1:1 with ana@example.com fri 3pm for 45 min")).toMatchObject({
    summary: "1:1 with Ana",
    attendees: ["ana@example.com"],
    start: at("2026-12-25", "15:00"),
    end: at("2026-12-25", "15:45"),
  });
  expect(when("Call with mom tomorrow at 6")).toEqual({
    start: at("2026-12-22", "18:00"),
    end: at("2026-12-22", "18:30"),
  });
  expect(when("Deep work tomorrow 9am for 2 hours").end).toBe(at("2026-12-22", "11:00"));
});

test("a day alone is all day, a meal alone has its hour", () => {
  expect(parse("Flight to SFO dec 28")).toMatchObject({
    summary: "Flight to SFO",
    all_day: true,
    start: utcDayStamp("2026-12-28"),
  });
  expect(parse("Holiday party jan 3 all day")).toMatchObject({
    summary: "Holiday party",
    all_day: true,
    start: utcDayStamp("2027-01-03"),
  });
  expect(when("dinner with the Petrosians saturday").start).toBe(at("2026-12-26", "19:00"));
});

test("a time already past today means tomorrow; none at all means the next hour", () => {
  expect(when("Pick up dry cleaning 9am").start).toBe(at("2026-12-22", "09:00"));
  expect(when("Pick up dry cleaning 4pm").start).toBe(at("2026-12-21", "16:00"));
  expect(when("Think about the roadmap").start).toBe(at("2026-12-21", "12:00"));
});

test("numbers and words that are not times stay in the title", () => {
  expect(parse("Dinner for 2 at 7 tomorrow")).toMatchObject({
    summary: "Dinner for 2",
    start: at("2026-12-22", "19:00"),
  });
  expect(parse("Look at budget tomorrow 10am").summary).toBe("Look at budget");
  expect(parse("Coffee at Blue Bottle with Ana tomorrow 8:30am")).toMatchObject({
    summary: "Coffee with Ana",
    location: "Blue Bottle",
  });
  expect(parse("Lunch with Tom tomorrow").summary).toBe("Lunch with Tom");
});

test("other ways to say the day", () => {
  expect(when("Dentist 12/30 3pm").start).toBe(at("2026-12-30", "15:00"));
  expect(when("Dentist 2027-01-05 3pm").start).toBe(at("2027-01-05", "15:00"));
  expect(when("Dentist the 4th of january 3pm").start).toBe(at("2027-01-04", "15:00"));
  expect(when("Check in in 3 days at 10am").start).toBe(at("2026-12-24", "10:00"));
  expect(when("Plan next week 10am").start).toBe(at("2026-12-28", "10:00"));
  expect(when("Run tonight").start).toBe(at("2026-12-21", "19:00"));
  expect(when("Run next mon 7am").start).toBe(at("2026-12-28", "07:00"));
});

test("blank text is nothing", () => {
  expect(parseQuickEvent("   ", now())).toBeNull();
});
