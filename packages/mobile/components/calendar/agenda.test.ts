import { expect, test } from "bun:test";
import { localDateTime } from "@mail/shared/src/lib/calendar";
import type { CalendarEvent } from "@mail/shared/src/lib/calendarTypes";
import { agendaBlocks, blockDays, dayAtEdge, dayAtTop, eventPast, responseLabel } from "./agenda";

const event = (id: string, day: string, from = "09:00", to = "10:00"): CalendarEvent => ({
  _id: id,
  account_id: "a",
  calendar_google_id: "c",
  google_id: id,
  summary: id,
  start: localDateTime(day, from),
  end: localDateTime(day, to),
  all_day: false,
  status: "confirmed",
  attendees: [],
  updated_at: 0,
});

test("empty days fold into one run, kept days and event days stand alone", () => {
  const blocks = agendaBlocks([event("x", "2026-03-04")], "2026-03-01", "2026-03-07", ["2026-03-02"]);
  expect(blocks.map((b) => [b.kind, blockDays(b)])).toEqual([
    ["empty", ["2026-03-01"]],
    ["day", ["2026-03-02"]],
    ["empty", ["2026-03-03"]],
    ["day", ["2026-03-04"]],
    ["empty", ["2026-03-05", "2026-03-06", "2026-03-07"]],
  ]);
});

test("a month change gets a heading and breaks an empty run", () => {
  const blocks = agendaBlocks([], "2026-03-30", "2026-04-02", []);
  expect(blocks.map((b) => b.kind)).toEqual(["empty", "month", "empty"]);
  expect(blockDays(blocks[0])).toEqual(["2026-03-30", "2026-03-31"]);
  expect(blocks[1]).toMatchObject({ kind: "month", month: "2026-04" });
  expect(blockDays(blocks[2])).toEqual(["2026-04-01", "2026-04-02"]);
});

test("an event crossing midnight lists on both days", () => {
  const late = { ...event("late", "2026-03-04", "22:00"), end: localDateTime("2026-03-05", "01:00") };
  const blocks = agendaBlocks([late], "2026-03-04", "2026-03-05", []);
  expect(blocks.map((b) => b.kind)).toEqual(["day", "day"]);
});

test("the day at the top edge follows the offset down and back up", () => {
  const events = ["2026-03-02", "2026-03-03", "2026-03-04", "2026-04-01"].map((day) => event(day, day));
  const blocks = agendaBlocks(events, "2026-03-01", "2026-04-01", []);
  // Rows 100pt apart; the month heading for April sits among them.
  const tops = blocks.map((_, i) => i * 100);
  const at = (offset: number) => dayAtEdge(blocks, tops, offset);
  expect(at(0)).toBe("2026-03-01");
  expect(at(250)).toBe("2026-03-03");
  expect(at(390)).toBe("2026-03-04");
  expect(at(410)).toBe("2026-03-05");
  expect(at(250)).toBe("2026-03-03"); // back up
  expect(at(100)).toBe("2026-03-02");
  const month = blocks.findIndex((b) => b.kind === "month");
  expect(at(month * 100 + 10)).toBe(blockDays(blocks[month - 1])[0]); // a heading keeps the day above
  expect(dayAtEdge(blocks, [], 500)).toBeNull();
});

test("a day heading in the top third wins over the sliver of the day above", () => {
  const events = ["2026-12-12", "2026-12-13", "2026-12-14"].map((day) => event(day, day));
  const blocks = agendaBlocks(events, "2026-12-12", "2026-12-14", []);
  // 12 is a tall block (0 to 400); 13's heading sits 40pt under the top edge.
  const tops = [0, 400, 700];
  expect(dayAtEdge(blocks, tops, 360 + 12)).toBe("2026-12-12");
  expect(dayAtTop(blocks, tops, 360, 600 / 3)).toBe("2026-12-13");
  // With no heading in the band, the day running across the top edge.
  expect(dayAtTop(blocks, tops, 100, 200)).toBe("2026-12-12");
  // A month heading in the band is passed over for the day after it.
  const across = agendaBlocks([event("a", "2026-11-30"), event("b", "2026-12-01")], "2026-11-30", "2026-12-01", []);
  expect(across.map((b) => b.kind)).toEqual(["day", "month", "day"]);
  expect(dayAtTop(across, [0, 300, 360], 280, 200)).toBe("2026-12-01");
});

test("an invite that has ended no longer asks for a reply, shown or spoken", () => {
  const invite = { ...event("revenue", "2026-12-15", "13:00", "13:30"), my_response: "needsAction" as const };
  const at = (time: string) => localDateTime("2026-12-15", time);
  expect(responseLabel(invite, eventPast(invite, "2026-12-15", at("12:00")))).toBe("Reply needed");
  expect(responseLabel(invite, eventPast(invite, "2026-12-15", at("17:17")))).toBeNull();
  // Other answers still read after the event.
  expect(responseLabel({ ...invite, my_response: "tentative" }, true)).toBe("Maybe");
  expect(responseLabel({ ...invite, my_response: "declined" }, true)).toBe("Declined");
});
