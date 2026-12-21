import { afterAll, beforeEach, expect, test } from "bun:test";
import { mailStore } from "./mailStore";
import type { Calendar, CalendarEvent } from "../lib/calendarTypes";
import { calendarPrefsOf } from "../lib/calendar";
import { calendarMobileView, calendarZoom } from "./selectors";
import { eventWriteState, findEvent, isLocalEvent, unsavedEvent } from "../lib/calendarLayout";
const calendar: Calendar = {
  _id: "cal-a",
  account_id: "a",
  google_id: "work",
  summary: "Work",
  access_role: "owner",
  updated_at: 1,
};
const event: CalendarEvent = {
  _id: "event-a",
  account_id: "a",
  calendar_google_id: "work",
  google_id: "event",
  summary: "Review",
  start: 1000,
  end: 2000,
  all_day: false,
  attendees: [],
  status: "confirmed",
  updated_at: 1,
};
beforeEach(() =>
  mailStore.setState({
    calendars: {},
    events: {},
    calendarOpenId: null,
    clientState: {},
    pending: {},
    toasts: [],
    accounts: {},
  }),
);
test("calendar deltas retain other sources and apply tombstones", () => {
  const state = mailStore.getState();
  state.syncTable("calendars", [
    calendar,
    { ...calendar, _id: "cal-b", account_id: "b" },
  ]);
  state.syncTable("events", [
    event,
    { ...event, _id: "event-b", account_id: "b" },
  ]);
  state.syncTable("events", [{ ...event, deleted: true, updated_at: 2 }]);
  expect(mailStore.getState().events["event-b"]).toBeDefined();
  expect(mailStore.getState().events["event-a"].deleted).toBe(true);
});
test("disconnect prunes the calendar cache and selected event", () => {
  mailStore.getState().syncTable("calendars", [calendar]);
  mailStore
    .getState()
    .syncTable("events", [
      event,
      { ...event, _id: "event-b", account_id: "b" },
    ]);
  mailStore.getState().setCalendarState({ calendarOpenId: event._id });
  mailStore.getState().pruneCalendarAccounts(["b"]);
  expect(Object.keys(mailStore.getState().events)).toEqual(["event-b"]);
  expect(mailStore.getState().calendars).toEqual({});
  expect(mailStore.getState().calendarOpenId).toBeNull();
});
test("an account echo with the same roster leaves the calendar slices alone", () => {
  mailStore.getState().syncTable("calendars", [calendar]);
  mailStore.getState().syncTable("events", [event, { ...event, _id: "event-b", account_id: "b" }]);
  mailStore.getState().setCalendarState({ calendarOpenId: event._id });
  const before = mailStore.getState();
  let wakes = 0;
  const unsubscribe = mailStore.subscribe(() => wakes++);
  mailStore.getState().pruneCalendarAccounts(["a", "b"]);
  unsubscribe();
  const after = mailStore.getState();
  expect(wakes).toBe(0);
  expect(after.events).toBe(before.events);
  expect(after.calendars).toBe(before.calendars);
  expect(after.calendarOpenId).toBe(event._id);
  // Only the slice with a departed account's rows changes; the open event
  // stays open when it belongs to an account that remains.
  mailStore.getState().pruneCalendarAccounts(["a"]);
  const pruned = mailStore.getState();
  expect(pruned.calendars).toBe(before.calendars);
  expect(Object.keys(pruned.events)).toEqual([event._id]);
  expect(pruned.calendarOpenId).toBe(event._id);
});
test("an older build's single calendar pref still reads, key by key", () => {
  const legacy = { hiddenCalendars: ["a:work"], meetings: { enabled: false, minutesBefore: 15 } };
  expect(calendarPrefsOf({ calendar: legacy })).toEqual(legacy);
  // A key of its own wins over the old copy; the other still falls back.
  expect(calendarPrefsOf({ calendar: legacy, prefs: { calendarHidden: [] } })).toEqual({
    hiddenCalendars: [],
    meetings: legacy.meetings,
  });
  expect(calendarPrefsOf({ calendar: legacy, calendarMeetings: { enabled: true } }).meetings).toEqual({ enabled: true });
  expect(calendarPrefsOf(null)).toEqual({});
});

// ————— optimistic calendar writes —————

type Sent = { action: string; args: any[] };
let sent: Sent[] = [];
let answer: (action: string) => Promise<unknown> = () => Promise.resolve(null);
const owner = {};
function wire() {
  sent = [];
  answer = () => Promise.resolve(null);
  (mailStore.getState() as any)._setDispatch(
    (action: string, args: any[]) => {
      sent.push({ action, args });
      return answer(action);
    },
    { owner },
  );
}
afterAll(() => (mailStore.getState() as any)._clearDispatch(owner));
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
const serverId = (n: string) => n.padEnd(32, "0");
const owned: CalendarEvent = {
  ...event,
  _id: serverId("owned"),
  google_id: "g-owned",
  organizer: { email: "work", self: true },
  attendees: [
    { email: "me@x.com", self: true, organizer: true, response_status: "accepted" },
    { email: "ann@x.com", response_status: "accepted", name: "Ann" },
  ],
};
const target = { account_id: "a", calendar_google_id: "work", google_id: "g-owned" };
const create = {
  client_id: "event-1",
  account_id: "a",
  calendar_google_id: "work",
  summary: "  Lunch ",
  start: 10_000,
  end: 20_000,
  all_day: false,
  location: "Cafe",
  description: "",
  attendees: ["Bob@X.com", "bob@x.com"],
};

test("createEvent shows the event at once and the server row supersedes it", async () => {
  wire();
  mailStore.getState().syncTable("calendars", [calendar]);
  mailStore.getState().createEvent(create);
  const stub = mailStore.getState().events["event-1"];
  expect(stub.google_id).toBe("local-event-event-1");
  expect(stub.summary).toBe("Lunch");
  expect(stub.attendees).toEqual([{ email: "bob@x.com", response_status: "needsAction" }]);
  expect(eventWriteState(stub, mailStore.getState().pending)).toBe("pending");
  await tick();
  expect(sent).toEqual([{ action: "createEvent", args: [create] }]);
  mailStore.getState().setCalendarState({ calendarOpenId: "event-1" });
  const row = { ...stub, _id: serverId("created"), google_id: "hash", updated_at: 5 };
  mailStore.getState().syncTable("events", [row]);
  const s = mailStore.getState();
  expect(s.events["event-1"]).toBeUndefined();
  expect(findEvent(s.events, "event-1")?._id).toBe(row._id);
  expect(s.calendarOpenId).toBe(row._id);
  expect(eventWriteState(s.events[row._id], s.pending)).toBeNull();
});

test("an edit holds against a stale echo and retires on the matching one", async () => {
  wire();
  mailStore.getState().syncTable("events", [owned]);
  mailStore.getState().updateEvent({
    ...target,
    patch: { summary: " Planning ", attendees: ["ANN@x.com", "cy@x.com"] },
  });
  let row = mailStore.getState().events[owned._id];
  expect(row.summary).toBe("Planning");
  expect(row.attendees).toEqual([
    { email: "ann@x.com", response_status: "accepted", name: "Ann" },
    { email: "cy@x.com", response_status: "needsAction" },
  ]);
  // A push from before the server has the write: the edit stays. (Once the
  // write is acknowledged, Convex delivers only pushes that include it, so
  // the engine lets the next push of the row through; see the engine's F9.)
  mailStore.getState().syncTable("events", [{ ...owned, updated_at: 2 }]);
  row = mailStore.getState().events[owned._id];
  expect(row.summary).toBe("Planning");
  expect(eventWriteState(row, mailStore.getState().pending)).toBe("pending");
  await tick();
  expect(sent[0]).toEqual({
    action: "updateEvent",
    args: [{ ...target, patch: { summary: " Planning ", attendees: ["ANN@x.com", "cy@x.com"] } }],
  });
  // The server's own patch echoes: the locks retire.
  mailStore.getState().syncTable("events", [{ ...owned, ...row, updated_at: 3 }]);
  row = mailStore.getState().events[owned._id];
  expect(eventWriteState(row, mailStore.getState().pending)).toBeNull();
});

test("an event created here can be edited and deleted before it syncs", async () => {
  wire();
  mailStore.getState().createEvent(create);
  const local = { account_id: "a", calendar_google_id: "work", google_id: "local-event-event-1" };
  mailStore.getState().updateEvent({ ...local, patch: { summary: "Dinner" } });
  expect(mailStore.getState().events["event-1"].summary).toBe("Dinner");
  mailStore.getState().deleteEvent(local);
  expect(mailStore.getState().events["event-1"].deleted).toBe(true);
  await tick();
  expect(sent.map((s) => s.action)).toEqual(["createEvent", "updateEvent", "deleteEvent"]);
});

test("rsvpEvent answers for me the way the server does", () => {
  wire();
  const invite: CalendarEvent = {
    ...owned,
    organizer: { email: "boss@x.com" },
    attendees: [
      { email: "boss@x.com", organizer: true, response_status: "accepted" },
      { email: "me@x.com", self: true, response_status: "needsAction" },
    ],
  };
  mailStore.getState().syncTable("events", [invite]);
  mailStore.getState().rsvpEvent({ ...target, response: "tentative" });
  const row = mailStore.getState().events[owned._id];
  expect(row.my_response).toBe("tentative");
  expect(row.attendees[1].response_status).toBe("tentative");
  expect(row.attendees[0].response_status).toBe("accepted");
});

test("a refused create keeps its row, marked, to retry or discard", async () => {
  wire();
  answer = () => Promise.reject(new Error("[CONVEX M(dispatch:dispatch)] Server Error\nUncaught Error: Calendar is read-only\n    at x"));
  mailStore.getState().createEvent(create);
  await tick();
  await tick();
  let row = mailStore.getState().events["event-1"];
  expect(row.write_error).toBe("Calendar is read-only");
  expect(isLocalEvent(row)).toBe(true);
  expect(eventWriteState(row, mailStore.getState().pending)).toBe("error");
  // One plain line that opens the event; the reason is the event's to show.
  expect(mailStore.getState().toasts.at(-1)).toMatchObject({ text: "Couldn’t add this event", kind: "error", eventId: "event-1" });
  answer = () => Promise.resolve(null);
  mailStore.getState().retryEvent("event-1");
  row = mailStore.getState().events["event-1"];
  expect(row.write_error).toBeUndefined();
  await tick();
  expect(sent.filter((s) => s.action === "createEvent")).toHaveLength(2);
  expect(sent[1].args[0].client_id).toBe("event-1");
  mailStore.getState().discardEvent("event-1");
  expect(mailStore.getState().events["event-1"]).toBeUndefined();
});

test("a refused create edited here goes out as a create with the edit", async () => {
  wire();
  answer = () => Promise.reject(new Error("Uncaught Error: Event times must be finite, ordered, and have a nonzero duration"));
  mailStore.getState().createEvent(create);
  await tick();
  await tick();
  expect(unsavedEvent(mailStore.getState().events["event-1"])).toBe(true);
  answer = () => Promise.resolve(null);
  const id = mailStore.getState().resendLocalEvent("event-1", { summary: " Dinner ", location: "Bistro" });
  expect(id).toBe("event-1");
  const row = mailStore.getState().events["event-1"];
  expect(row.summary).toBe("Dinner");
  expect(row.location).toBe("Bistro");
  expect(row.write_error).toBeUndefined();
  await tick();
  // No update against a row the server never made: a second create.
  expect(sent.map((s) => s.action)).toEqual(["createEvent", "createEvent"]);
  expect(sent[1].args[0]).toMatchObject({ client_id: "event-1", summary: "Dinner", location: "Bistro", attendees: ["bob@x.com"] });
  // The server accepts it and its row supersedes the stub.
  const synced = { ...row, _id: serverId("dinner"), google_id: "g-dinner", updated_at: 9 };
  mailStore.getState().syncTable("events", [synced]);
  const s = mailStore.getState();
  expect(s.events["event-1"]).toBeUndefined();
  expect(findEvent(s.events, "event-1")?.summary).toBe("Dinner");
  expect(eventWriteState(s.events[synced._id], s.pending)).toBeNull();
});

test("a create refused for its client id goes out again under a new one", async () => {
  wire();
  answer = () => Promise.reject(new Error("Uncaught Error: This draft was already created with different or unverified details. Open the existing event to apply your changes, or start a new draft to create a separate event."));
  mailStore.getState().createEvent(create);
  await tick();
  await tick();
  mailStore.getState().setCalendarState({ calendarOpenId: "event-1" });
  answer = () => Promise.resolve(null);
  mailStore.getState().retryEvent("event-1");
  const s = mailStore.getState();
  expect(s.events["event-1"]).toBeUndefined();
  const fresh = Object.values(s.events).filter((row) => !row.deleted);
  expect(fresh).toHaveLength(1);
  expect(fresh[0].client_id).not.toBe("event-1");
  expect(fresh[0].summary).toBe("Lunch");
  expect(fresh[0].write_error).toBeUndefined();
  expect(s.calendarOpenId).toBe(fresh[0]._id);
  await tick();
  expect(sent.at(-1)?.args[0].client_id).toBe(fresh[0].client_id);
});

test("a refused edit rolls back and says why on the row", async () => {
  wire();
  mailStore.getState().syncTable("events", [owned]);
  answer = () => Promise.reject(new Error("Uncaught Error: Only the organizer can edit an event in a writable calendar"));
  mailStore.getState().updateEvent({ ...target, patch: { summary: "Nope" } });
  await tick();
  await tick();
  const s = mailStore.getState();
  expect(s.events[owned._id].summary).toBe("Review");
  expect(s.events[owned._id].write_error).toContain("Only the organizer");
  expect(s.events[owned._id].write_refused).toBe("change");
  // The toast says what didn't happen, never the server's wording.
  expect(s.toasts.at(-1)).toMatchObject({ text: "Couldn’t save your change to this event", eventId: owned._id });
  expect(s.toasts.some((t) => t.text.includes("organizer"))).toBe(false);
  // The refused edit was never queued on the server, so Retry has nothing
  // to send: the row keeps saying it failed rather than looking saved.
  answer = () => Promise.resolve(null);
  const before = sent.length;
  s.retryEvent(owned._id);
  let row = mailStore.getState().events[owned._id];
  expect(eventWriteState(row, mailStore.getState().pending)).toBe("error");
  expect(row.summary).toBe("Review");
  await tick();
  expect(sent.length).toBe(before);
  // Dismissing clears it.
  mailStore.getState().markEventWriteError(owned._id, null);
  row = mailStore.getState().events[owned._id];
  expect(row.write_error).toBeUndefined();
  expect(row.write_refused).toBeUndefined();
});

test("a refused edit of a created event whose echo is not here yet is not a refused create", async () => {
  wire();
  mailStore.getState().createEvent(create);
  await tick();
  // The server took the create, but its row has not reached this phone, so
  // the edit addresses the local row and the server refuses it.
  answer = (action) =>
    action === "updateEvent" ? Promise.reject(new Error("Uncaught Error: Event title is too long")) : Promise.resolve(null);
  mailStore.getState().updateEvent({
    account_id: "a",
    calendar_google_id: "work",
    google_id: "local-event-event-1",
    patch: { summary: "x".repeat(600) },
  });
  await tick();
  await tick();
  const row = mailStore.getState().events["event-1"];
  expect(isLocalEvent(row)).toBe(true);
  expect(row.summary).toBe("Lunch");
  expect(row.write_error).toContain("too long");
  expect(row.write_refused).toBe("change");
  expect(unsavedEvent(row)).toBe(false);
  // Retry must not send the create again: that would add a second event.
  const before = sent.length;
  mailStore.getState().retryEvent("event-1");
  await tick();
  expect(sent.length).toBe(before);
  expect(mailStore.getState().events["event-1"].write_error).toContain("too long");
});

test("a Google-side error on a synced row retries through the server queue", async () => {
  wire();
  mailStore.getState().syncTable("events", [{ ...owned, write_error: "Google Calendar is unavailable" }]);
  answer = () => Promise.resolve(null);
  mailStore.getState().retryEvent(owned._id);
  expect(mailStore.getState().events[owned._id].write_error).toBeUndefined();
  await tick();
  expect(sent.at(-1)).toEqual({ action: "retryCalendarWrites", args: [{ account_id: "a" }] });
});

test("calendar visibility and meeting alerts are store actions over their own prefs", () => {
  wire();
  mailStore.getState().syncTable("calendars", [
    calendar,
    { ...calendar, _id: "cal-h", google_id: "holidays", selected: false },
  ]);
  mailStore.getState().setMeetingAlerts({ minutesBefore: 10 });
  mailStore.getState().toggleCalendar("a:work");
  let prefs = calendarPrefsOf(mailStore.getState().clientState);
  // An unselected calendar was already hidden; spelling the list out keeps it so.
  expect(prefs.hiddenCalendars?.sort()).toEqual(["a:holidays", "a:work"]);
  expect(prefs.meetings).toEqual({ enabled: true, minutesBefore: 10 });
  mailStore.getState().setCalendarHidden("a:holidays", false);
  mailStore.getState().setMeetingAlerts({ enabled: false });
  prefs = calendarPrefsOf(mailStore.getState().clientState);
  expect(prefs.hiddenCalendars).toEqual(["a:work"]);
  expect(prefs.meetings).toEqual({ enabled: false, minutesBefore: 10 });
  // Show all and Hide all set the whole list and keep the other keys.
  mailStore.getState().setHiddenCalendars(["a:work", "a:holidays", "a:work"]);
  prefs = calendarPrefsOf(mailStore.getState().clientState);
  expect(prefs.hiddenCalendars?.sort()).toEqual(["a:holidays", "a:work"]);
  expect(prefs.meetings).toEqual({ enabled: false, minutesBefore: 10 });
  mailStore.getState().setHiddenCalendars([]);
  expect(calendarPrefsOf(mailStore.getState().clientState).hiddenCalendars).toEqual([]);
});


test("the phone's calendar view is its own pref and never rewrites the calendar pref", async () => {
  wire();
  mailStore.getState().syncTable("calendars", [calendar]);
  mailStore.getState().setMeetingAlerts({ enabled: false });
  mailStore.getState().setCalendarHidden("a:work", true);
  await tick();
  const hiddenPref = mailStore.getState().clientState.calendarHidden;
  const meetingsPref = mailStore.getState().clientState.calendarMeetings;
  sent = [];
  mailStore.getState().setCalendarMobileView("month");
  await tick();
  // Switching views sends only the view: a stale copy of the hidden
  // calendars or meeting alerts never rides along to undo another device.
  expect(sent.map((call) => call.args)).toEqual([["calendarMobileView", "month"]]);
  expect(mailStore.getState().clientState.calendarHidden).toBe(hiddenPref);
  expect(mailStore.getState().clientState.calendarMeetings).toBe(meetingsPref);
  expect(calendarMobileView(mailStore.getState())).toBe("month");
  mailStore.getState().toggleCalendar("a:work");
  mailStore.getState().setMeetingAlerts({ minutesBefore: 5 });
  const prefs = calendarPrefsOf(mailStore.getState().clientState);
  expect(prefs.meetings).toEqual({ enabled: false, minutesBefore: 5 });
  expect(calendarMobileView(mailStore.getState())).toBe("month");
  // The echo folds the key into `prefs`; an older build kept it in the
  // calendar pref. Both still read.
  expect(calendarMobileView({ clientState: { prefs: { calendarMobileView: "day" } } })).toBe("day");
  expect(calendarMobileView({ clientState: { calendar: { mobileView: "day" } } })).toBe("day");
  expect(calendarMobileView({ clientState: { calendarMobileView: "week" } })).toBe("list");
});

test("the timeline zoom is its own local-first pref", async () => {
  wire();
  mailStore.getState().setCalendarHidden("a:work", true);
  await tick();
  const hiddenPref = mailStore.getState().clientState.calendarHidden;
  sent = [];
  expect(calendarZoom(mailStore.getState())).toBe("comfortable");
  mailStore.getState().setCalendarZoom("scaled");
  await tick();
  expect(sent.map((call) => call.args)).toEqual([["calendarZoom", "scaled"]]);
  expect(mailStore.getState().clientState.calendarHidden).toBe(hiddenPref);
  expect(calendarZoom(mailStore.getState())).toBe("scaled");
  expect(calendarZoom({ clientState: { prefs: { calendarZoom: "compact" } } })).toBe("compact");
  expect(calendarZoom({ clientState: { calendarZoom: "huge" } })).toBe("comfortable");
});

test("hiding a calendar here and changing reminders elsewhere both survive", async () => {
  wire();
  // The server keeps each preference key as its own field, written by
  // whichever device sent it last.
  const server: Record<string, unknown> = {};
  const land = () => {
    for (const call of sent) if (call.action === "setClientPref") server[call.args[0]] = call.args[1];
    sent = [];
  };
  mailStore.getState().syncTable("calendars", [calendar]);
  // The phone hides a calendar...
  mailStore.getState().setCalendarHidden("a:work", true);
  await tick();
  // ...while the web, which has not heard of that yet, changes its reminder.
  const web = { calendarMeetings: { enabled: true, minutesBefore: 30 } };
  land();
  Object.assign(server, web);
  mailStore.getState().syncTable("clientState", { prefs: { ...server } } as any);
  let prefs = calendarPrefsOf(mailStore.getState().clientState);
  expect(prefs).toEqual({ hiddenCalendars: ["a:work"], meetings: { enabled: true, minutesBefore: 30 } });
  // And the reverse: a reminder changed here leaves the hidden list as the
  // server has it, whatever this device last saw of it.
  server.calendarHidden = [];
  mailStore.getState().setMeetingAlerts({ enabled: false });
  await tick();
  expect(sent.map((call) => call.args[0])).toEqual(["calendarMeetings"]);
  land();
  mailStore.getState().syncTable("clientState", { prefs: { ...server } } as any);
  prefs = calendarPrefsOf(mailStore.getState().clientState);
  expect(prefs).toEqual({ hiddenCalendars: [], meetings: { enabled: false, minutesBefore: 30 } });
});

test("a refused delete takes its Undo away, so no second copy is created", async () => {
  wire();
  mailStore.setState({ undoStack: [], toasts: [] } as any);
  mailStore.getState().syncTable("calendars", [calendar]);
  const solo: CalendarEvent = { ...owned, _id: serverId("refused"), google_id: "g-refused", attendees: [] };
  mailStore.getState().syncTable("events", [solo]);
  answer = () => Promise.reject(new Error("Uncaught Error: You don't have permission to delete this event"));
  mailStore.getState().deleteEvent({ ...target, google_id: "g-refused" });
  expect(mailStore.getState().undoStack.at(-1)?.event).toBeDefined();
  await tick();
  await tick();
  let s = mailStore.getState();
  expect(s.events[solo._id].deleted).toBeFalsy();
  expect(s.events[solo._id].write_refused).toBe("change");
  expect(s.undoStack.some((entry) => entry.event)).toBe(false);
  expect(s.toasts.some((t) => t.kind === "undo")).toBe(false);
  expect(s.toasts.at(-1)).toMatchObject({ text: "Couldn’t delete this event", kind: "error", eventId: solo._id });
  // An Undo already on the stack for it (another path to the same state)
  // does nothing while the event is still there.
  answer = () => Promise.resolve(null);
  mailStore.setState({
    undoStack: [{ label: "Event deleted", ops: [], event: { client_id: "event-copy", account_id: "a", calendar_google_id: "work", summary: solo.summary, start: solo.start, end: solo.end, all_day: false } }],
  } as any);
  const before = sent.length;
  s.undo();
  await tick();
  s = mailStore.getState();
  expect(sent.length).toBe(before);
  expect(s.events["event-copy"]).toBeUndefined();
});

test("deleting a single guestless event offers Undo, which creates it again", async () => {
  wire();
  mailStore.setState({ undoStack: [] } as any);
  mailStore.getState().syncTable("calendars", [calendar]);
  const solo: CalendarEvent = {
    ...owned,
    _id: serverId("solo"),
    google_id: "g-solo",
    location: "Desk",
    attendees: [],
  };
  mailStore.getState().syncTable("events", [solo]);
  mailStore.getState().deleteEvent({ ...target, google_id: "g-solo" });
  let s = mailStore.getState();
  expect(s.events[solo._id].deleted).toBe(true);
  expect(s.toasts.at(-1)).toMatchObject({ text: "Event deleted", kind: "undo" });
  s.undo();
  await tick();
  s = mailStore.getState();
  const restore = sent.at(-1)!;
  expect(restore.action).toBe("createEvent");
  expect(restore.args[0]).toMatchObject({
    account_id: "a",
    calendar_google_id: "work",
    summary: "Review",
    location: "Desk",
    start: 1000,
    end: 2000,
    all_day: false,
  });
  expect(restore.args[0].attendees).toBeUndefined();
  expect(s.events[restore.args[0].client_id]?.summary).toBe("Review");
  expect(s.toasts.at(-1)?.text).toBe("Event restored");
  // A copy would lose the Meet link Google attached, so no Undo.
  const meet: CalendarEvent = { ...solo, _id: serverId("meet"), google_id: "g-meet", native_conference_url: "https://meet.google.com/abc-defg-hij", conference_url: "https://meet.google.com/abc-defg-hij" };
  mailStore.getState().syncTable("events", [meet]);
  mailStore.getState().deleteEvent({ ...target, google_id: "g-meet" });
  expect(mailStore.getState().toasts.at(-1)).toMatchObject({ text: "Event deleted", kind: "info" });
  // With guests a copy would invite them again, so no Undo.
  mailStore.getState().syncTable("events", [owned]);
  mailStore.getState().deleteEvent(target);
  expect(mailStore.getState().toasts.at(-1)).toMatchObject({ text: "Event deleted", kind: "info" });
});
test("discarding a change Google refused clears the error, and a refused create takes the event with it", () => {
  const s = mailStore.getState();
  s.syncTable("calendars", [calendar]);
  s.syncTable("events", [
    { ...event, write_error: "Calendar PATCH /x failed (400): Bad Request" },
    { ...event, _id: "event-new", google_id: "made", write_error: "Calendar POST /x failed (400): Bad Request" },
  ]);
  s.discardCalendarWrite({ account_id: "a", calendar_google_id: "work", google_id: "event" });
  s.discardCalendarWrite({ account_id: "a", calendar_google_id: "work", google_id: "made" });
  const { events } = mailStore.getState();
  expect(events["event-a"].write_error).toBeUndefined();
  expect(events["event-a"].deleted).toBeFalsy();
  expect(events["event-new"].write_error).toBeUndefined();
  expect(events["event-new"].deleted).toBe(true);
});
