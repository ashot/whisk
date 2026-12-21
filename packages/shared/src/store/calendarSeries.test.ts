import { beforeEach, expect, test } from "bun:test";
import { mailStore } from "./mailStore";

const HOUR = 3_600_000;
const start = (() => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + ((8 - d.getUTCDay()) % 7 || 7));
  d.setUTCHours(14, 0, 0, 0);
  return d.getTime();
})();
const stamp = (ms: number) => `${new Date(ms).toISOString().replace(/[-:]/g, "").slice(0, 15)}Z`;

beforeEach(() =>
  mailStore.setState({ calendars: {}, events: {}, calendarOpenId: null, clientState: {}, pending: {}, toasts: [], accounts: {} }),
);

const live = () => Object.values(mailStore.getState().events).filter((e) => !e.deleted).sort((a, b) => a.start - b.start);

function createSeries() {
  mailStore.getState().createEvent({
    client_id: "new", account_id: "a", calendar_google_id: "work", summary: "Gym", start, end: start + HOUR, all_day: false,
    recurrence: ["RRULE:FREQ=DAILY;COUNT=4"], time_zone: "UTC",
  });
}

test("a new series shows its occurrences under the ids the server gives them", () => {
  createSeries();
  const rows = live();
  expect(rows.map((r) => r._id)).toEqual([0, 1, 2, 3].map((i) => `new_${stamp(start + i * 24 * HOUR)}`));
  expect(rows.every((r) => r.client_id === r._id && r.recurring_event_id === "local-event-new" && r.series?.recurrence[0] === "RRULE:FREQ=DAILY;COUNT=4")).toBe(true);
  expect(mailStore.getState().events.new).toMatchObject({ recurring: true, deleted: true });
});

test("this and following, then all events, then deleting the rest", () => {
  createSeries();
  const third = live()[2];
  mailStore.getState().updateEvent({
    account_id: "a", calendar_google_id: "work", google_id: third.google_id, scope: "following", client_id: "split", time_zone: "UTC",
    patch: { summary: "Swim" },
  });
  expect(live().map((r) => r.summary)).toEqual(["Gym", "Gym", "Swim", "Swim"]);
  expect(live()[2]).toMatchObject({ _id: `split_${stamp(start + 2 * 24 * HOUR)}`, recurring_event_id: "local-event-split" });
  expect(live()[0].series!.recurrence[0]).toMatch(/UNTIL=/);

  const first = live()[0];
  mailStore.getState().updateEvent({
    account_id: "a", calendar_google_id: "work", google_id: first.google_id, scope: "all", client_id: "later", time_zone: "UTC",
    patch: { start: first.start + HOUR, end: first.end + HOUR },
  });
  expect(live().map((r) => new Date(r.start).getUTCHours())).toEqual([15, 15, 14, 14]);

  mailStore.getState().deleteEvent({ account_id: "a", calendar_google_id: "work", google_id: live()[3].google_id, scope: "all" });
  expect(live().map((r) => r.summary)).toEqual(["Gym", "Gym"]);
});

test("a reply to all events answers every occurrence", () => {
  const base = { account_id: "a", calendar_google_id: "work", recurring_event_id: "s", summary: "Standup", all_day: false, status: "confirmed" as const, updated_at: 1, attendees: [{ email: "me@x.org", self: true, response_status: "needsAction" }], my_response: "needsAction" as const };
  mailStore.getState().syncTable("events", [0, 1].map((i) => ({ ...base, _id: `e${i}`, google_id: `s_${i}`, start: start + i * HOUR, end: start + i * HOUR + 1 })));
  mailStore.getState().rsvpEvent({ account_id: "a", calendar_google_id: "work", google_id: "s_0", response: "declined", scope: "all" });
  expect(live().map((r) => r.my_response)).toEqual(["declined", "declined"]);
  expect(live().every((r) => r.attendees[0].response_status === "declined")).toBe(true);
});
