import { afterAll, beforeEach, expect, test } from "bun:test";
import { mailStore } from "./mailStore";
import { MAIL_PLATFORM_CONFIG } from "./registry";
import type { CalendarEvent } from "../lib/calendarTypes";

// "Discard my change" on an event Google refused: the store drops the error at
// once and queues the discard for the server, which reads Google's copy back.

const owner = {};
let sent: Array<{ action: string; args: any[] }> = [];
beforeEach(() => {
  mailStore.setState({ calendars: {}, events: {}, calendarOpenId: null, clientState: {}, pending: {}, toasts: [], accounts: {} });
  sent = [];
  (mailStore.getState() as any)._setDispatch(
    (action: string, args: any[]) => {
      sent.push({ action, args });
      return Promise.resolve(null);
    },
    { owner },
  );
});
afterAll(() => (mailStore.getState() as any)._clearDispatch(owner));
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

const refused: CalendarEvent = {
  _id: "r".padEnd(32, "0"),
  account_id: "a",
  calendar_google_id: "work",
  google_id: "g-refused",
  summary: "Linear cycle",
  start: 0,
  end: 86_400_000,
  all_day: true,
  attendees: [],
  status: "confirmed",
  organizer: { email: "work", self: true },
  write_error: "Calendar PATCH /calendar/v3/calendars/work/events/g-refused failed (400): Invalid start time.",
  updated_at: 1,
};
const target = { account_id: "a", calendar_google_id: "work", google_id: "g-refused" };

test("discarding a refused edit clears the error now and reaches the server", async () => {
  mailStore.getState().syncTable("events", [refused]);
  mailStore.getState().discardCalendarWrite(target);
  const row = mailStore.getState().events[refused._id];
  expect(row.write_error).toBeUndefined();
  expect(row.deleted).toBeUndefined();
  await tick();
  expect(sent).toEqual([{ action: "discardCalendarWrite", args: [target] }]);
  expect(MAIL_PLATFORM_CONFIG.mustDeliverActions?.has("discardCalendarWrite")).toBe(true);
});

test("discarding a create Google refused removes the event", () => {
  mailStore.getState().syncTable("events", [
    { ...refused, write_error: "Calendar POST /calendar/v3/calendars/work/events failed (403): Forbidden" },
  ]);
  mailStore.getState().setCalendarState({ calendarOpenId: refused._id });
  mailStore.getState().discardCalendarWrite(target);
  expect(mailStore.getState().events[refused._id].deleted).toBe(true);
  expect(mailStore.getState().calendarOpenId).toBeNull();
});
