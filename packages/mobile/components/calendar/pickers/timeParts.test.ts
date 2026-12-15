import { describe, expect, test } from "bun:test";
import {
  addMonths,
  durationLabel,
  endAfter,
  endsBeforeStart,
  formMinutes,
  hourOptions,
  joinTime,
  minuteOptions,
  splitTime,
} from "./timeParts";

const form = {
  title: "",
  allDay: false,
  startDay: "2026-03-10",
  endDay: "2026-03-10",
  startTime: "09:30",
  endTime: "10:00",
  guests: "",
  location: "",
  notes: "",
};

describe("time wheels", () => {
  test("split and join round trip on a 12 hour clock", () => {
    for (const time of ["00:00", "00:05", "09:30", "12:00", "12:45", "13:10", "23:55"]) {
      expect(joinTime(splitTime(time, true), true)).toBe(time);
      expect(joinTime(splitTime(time, false), false)).toBe(time);
    }
    expect(splitTime("00:15", true)).toEqual({ hour: 12, minute: 15, meridiem: "AM" });
    expect(splitTime("12:15", true)).toEqual({ hour: 12, minute: 15, meridiem: "PM" });
    expect(splitTime("14:05", true)).toEqual({ hour: 2, minute: 5, meridiem: "PM" });
  });

  test("flipping AM and PM keeps the hour", () => {
    expect(joinTime({ ...splitTime("09:30", true), meridiem: "PM" }, true)).toBe("21:30");
    expect(joinTime({ ...splitTime("12:30", true), meridiem: "AM" }, true)).toBe("00:30");
  });

  test("hour and minute stops", () => {
    expect(hourOptions(true)).toHaveLength(12);
    expect(hourOptions(true)[0]).toBe(12);
    expect(hourOptions(false)).toHaveLength(24);
    expect(minuteOptions(30)).toEqual([0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55]);
    expect(minuteOptions(7)).toContain(7);
    expect(minuteOptions(7).indexOf(7)).toBe(2);
  });
});

describe("lengths", () => {
  test("labels", () => {
    expect(durationLabel(15)).toBe("15m");
    expect(durationLabel(60)).toBe("1h");
    expect(durationLabel(90)).toBe("1h 30m");
  });

  test("a preset sets the end from the start, across midnight too", () => {
    expect(endAfter(form, 60)).toEqual({ endDay: "2026-03-10", endTime: "10:30" });
    expect(endAfter({ startDay: "2026-03-10", startTime: "23:30" }, 60)).toEqual({
      endDay: "2026-03-11",
      endTime: "00:30",
    });
    expect(endAfter({ startDay: "bad", startTime: "09:00" }, 30)).toBeNull();
  });

  test("minutes and end before start", () => {
    expect(formMinutes(form)).toBe(30);
    expect(endsBeforeStart(form)).toBe(false);
    expect(endsBeforeStart({ ...form, endTime: "09:30" })).toBe(true);
    expect(endsBeforeStart({ ...form, allDay: true })).toBe(false);
    expect(endsBeforeStart({ ...form, allDay: true, endDay: "2026-03-09" })).toBe(true);
  });

  test("months roll over years", () => {
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(addMonths("2026-01", -1)).toBe("2025-12");
    expect(addMonths("2026-05", 0)).toBe("2026-05");
  });
});
