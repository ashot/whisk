import { expect, test } from "bun:test";
import { mailStore } from "./mailStore";
import { subscribeCalendar } from "./calendarSync";

test("subscribeCalendar fills the store and reports readiness and trouble", async () => {
  mailStore.setState({ calendars: {}, events: {}, pending: {} });
  let pushCalendars: (rows: any[]) => void = () => {};
  let failCalendars = () => {};
  const pages: number[] = [];
  let pushEvents: (page: any) => void = () => {};
  const stopped: string[] = [];
  const stop = subscribeCalendar({
    calendars: (update, failed) => {
      pushCalendars = update;
      failCalendars = failed;
      return () => stopped.push("calendars");
    },
    events: (since, update) => {
      pages.push(since);
      if (since === 0) pushEvents = update;
      return () => stopped.push(`events:${since}`);
    },
    ensureDemo: () => Promise.resolve(),
  });
  expect(mailStore.getState().calendarReady).toBe(false);
  pushCalendars([{ _id: "c", account_id: "a", google_id: "w", summary: "W", access_role: "owner", updated_at: 1 }]);
  pushEvents({ rows: [{ _id: "e", account_id: "a", calendar_google_id: "w", google_id: "e", summary: "E", start: 1, end: 2, all_day: false, attendees: [], status: "confirmed", updated_at: 1 }], nextSince: 5, hasMore: false });
  await Promise.resolve();
  expect(Object.keys(mailStore.getState().events)).toEqual(["e"]);
  expect(mailStore.getState().calendarReady).toBe(true);
  failCalendars();
  expect(mailStore.getState().calendarSyncError).toContain("saved schedule");
  stop();
  expect(stopped).toEqual(["calendars", "events:0"]);
});
