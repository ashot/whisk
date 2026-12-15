import { describe, expect, test } from "bun:test";
import { calendarLink } from "./calendarLink";

describe("calendarLink", () => {
  test("the calendar, with or without a day", () => {
    expect(calendarLink("tersemail://calendar")).toEqual({ screen: "calendar", day: undefined });
    expect(calendarLink("tersemail:///calendar?day=2026-12-18")).toEqual({ screen: "calendar", day: "2026-12-18" });
    expect(calendarLink("tersemail://calendar?day=tomorrow")).toEqual({ screen: "calendar", day: undefined });
  });

  test("an event, its id decoded", () => {
    expect(calendarLink("tersemail://event/abc123")).toEqual({ screen: "event", id: "abc123" });
    expect(calendarLink("tersemail://event/local-event-a%3Ab")).toEqual({ screen: "event", id: "local-event-a:b" });
  });

  test("anything else is left to the router", () => {
    expect(calendarLink("tersemail://event/edit?day=2026-12-18")).toBeNull();
    expect(calendarLink("tersemail://thread/123")).toBeNull();
    expect(calendarLink("tersemail://expo-development-client/?url=http%3A%2F%2F127.0.0.1%3A8081")).toBeNull();
  });
});
