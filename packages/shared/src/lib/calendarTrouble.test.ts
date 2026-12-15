import { expect, test } from "bun:test";
import type { CalendarEvent } from "./calendarTypes";
import { accountCalendarProblem, calendarTrouble } from "./calendarTrouble";

const account = (extra: Record<string, unknown> = {}) => ({
  _id: "a1",
  email: "me@example.com",
  calendar_enabled: true,
  ...extra,
});
const event = (id: string, start: number, extra: Partial<CalendarEvent> = {}): CalendarEvent => ({
  _id: id,
  account_id: "a1",
  calendar_google_id: "c",
  google_id: id,
  summary: id,
  start,
  end: start + 1,
  all_day: false,
  attendees: [],
  status: "confirmed",
  updated_at: 0,
  ...extra,
});

test("nothing wrong says nothing", () => {
  expect(calendarTrouble([account()], [event("x", 1)], null)).toBeNull();
});

test("one refused edit is a change that didn't reach Google, not a sync failure", () => {
  const trouble = calendarTrouble(
    [account({ calendar_write_error: "Calendar permission denied" })],
    [event("ok", 1), event("refused", 5, { write_error: "Calendar permission denied" })],
    null,
  );
  expect(trouble).toEqual({
    kind: "write",
    text: "A change didn't reach Google Calendar",
    accountIds: ["a1"],
    eventId: "refused",
  });
});

test("a server that still folds the write error into calendar_error reads as a write", () => {
  const trouble = calendarTrouble(
    [account({ calendar_error: "denied", calendar_write_error: "denied" })],
    [event("refused", 5, { write_error: "denied" })],
    null,
  );
  expect(trouble?.kind).toBe("write");
});

test("a real sync failure keeps the isn't syncing copy and wins over a write", () => {
  const trouble = calendarTrouble(
    [account({ calendar_error: "Google said 503", calendar_write_error: "denied" })],
    [event("refused", 5, { write_error: "denied" })],
    null,
  );
  expect(trouble).toEqual({ kind: "sync", text: "me@example.com isn't syncing", accountIds: ["a1"] });
  expect(calendarTrouble([account()], [], "offline")?.text).toBe("Calendar isn't syncing");
});

test("an account write error with no event left to show still reports, without a link", () => {
  const trouble = calendarTrouble([account({ calendar_write_error: "denied" })], [], null);
  expect(trouble).toMatchObject({ kind: "write", eventId: null });
});

test("a refused write the server left in calendar_error is not a sync failure", () => {
  const error = "Calendar PATCH /calendar/v3/calendars/x/events/y failed (400): Invalid start time.";
  // The change was discarded: nothing is left to review, so nothing shows.
  expect(calendarTrouble([account({ calendar_error: error })], [event("x", 1)], null)).toBeNull();
  // Still refused: the change, not the account, is what the line names.
  expect(
    calendarTrouble([account({ calendar_error: error })], [event("y", 5, { write_error: error })], null)?.kind,
  ).toBe("write");
  // A read failing is still sync.
  expect(
    calendarTrouble([account({ calendar_error: "Calendar GET /calendar/v3/users/me/calendarList failed (503)" })], [], null)
      ?.kind,
  ).toBe("sync");
});

test("a settings card never shows the server's raw error, and offers Try again only when it can work", () => {
  const refused = "Calendar PATCH /calendar/v3/calendars/me%40example.com/events/d79de3 failed (400): Invalid start time.";
  // Discarded on an older server: the refusal lingers in calendar_error only.
  expect(accountCalendarProblem(account({ calendar_error: refused }))).toBeNull();
  expect(accountCalendarProblem(account({ calendar_error: refused, calendar_write_error: refused }))).toMatchObject({
    kind: "write",
    text: "A change didn't reach Google Calendar.",
    retryable: false,
    urgent: false,
  });
  // Still on an event: named by the event, worded, no retry for a 400.
  const failed = event("e", 5, { summary: "Standup", write_error: refused });
  const onEvent = accountCalendarProblem(account({ calendar_error: refused }), failed)!;
  expect(onEvent).toMatchObject({ kind: "write", retryable: false, urgent: true, event: failed });
  expect(onEvent.text).toBe("Standup: Google didn’t accept the new time.");
  // Google's trouble can pass: Try again is offered.
  const busy = accountCalendarProblem(account({ calendar_write_error: "Calendar PATCH /calendar/v3/x failed (503): Backend Error" }))!;
  expect(busy).toMatchObject({ retryable: true, urgent: true });
  expect(busy.text).not.toContain("503");
  // Sync trouble is worded too.
  const sync = accountCalendarProblem(account({ calendar_error: "Calendar GET /calendar/v3/users/me/calendarList failed (503)" }))!;
  expect(sync).toMatchObject({ kind: "sync", retryable: true, urgent: true, text: "Calendar isn't syncing with Google right now." });
  expect(accountCalendarProblem(account())).toBeNull();
});
