import type {
  Calendar,
  CalendarEvent,
  CalendarPreferences,
} from "./calendarTypes";
import {
  addCalendarDays,
  calendarKey,
  calendarPrefsOf,
  calendarVisible,
  compareDayEvents,
  eventsForDay,
  localDayKey,
  localDayStart,
  utcDayStamp,
  writableCalendar,
  withoutCopies,
} from "./calendar";

// Pure selectors every calendar screen reads through, on web and on the
// phone. Each takes plain store slices, so a screen can memoize on them.

const MINUTE = 60_000;
const DAY_MINUTES = 24 * 60;

type AccountLike = { provider?: string; calendar_enabled?: boolean };

/** What a calendar view reads of the accounts, as a string. A store
 *  selector returning it compares by value, so an account doc restamped by
 *  every Gmail sync (last_synced_at, history_id) leaves the view alone. */
export function calendarAccountsKey(
  accounts: Record<string, AccountLike> | undefined,
): string {
  return JSON.stringify(
    Object.keys(accounts ?? {})
      .sort()
      .map((id) => [id, accounts![id].provider ?? null, !!accounts![id].calendar_enabled]),
  );
}

let accountsKey = "";
let accountsDigest: Record<string, AccountLike> = {};

/** The accounts a calendarAccountsKey describes, one object per key, so a
 *  memo keyed on it holds across renders and screens. */
export function calendarAccounts(key: string): Record<string, AccountLike> {
  if (key !== accountsKey) {
    const rows = JSON.parse(key) as [string, string | null, boolean][];
    accountsDigest = Object.fromEntries(
      rows.map(([id, provider, enabled]) => [
        id,
        { ...(provider ? { provider } : {}), calendar_enabled: enabled },
      ]),
    );
    accountsKey = key;
  }
  return accountsDigest;
}

/** Calendars of the session's accounts that have calendar access, grouped by
 *  account with the primary calendar first. */
export function connectedCalendars(
  calendars: Record<string, Calendar>,
  accounts: Record<string, AccountLike>,
): Calendar[] {
  return Object.values(calendars)
    .filter((calendar) => {
      const account = accounts[calendar.account_id];
      return (
        !calendar.deleted &&
        !!account &&
        (account.provider === "demo" || !!account.calendar_enabled)
      );
    })
    .sort(
      (a, b) =>
        a.account_id.localeCompare(b.account_id) ||
        Number(!!b.primary) - Number(!!a.primary) ||
        a.summary.localeCompare(b.summary),
    );
}

/** Calendar names that appear more than once among `calendars`. Primary
 *  calendars are named after their account, but secondary ones like
 *  "Personal" can repeat across accounts; only those rows need the account's
 *  email beside the name. */
export function sharedCalendarNames(calendars: Calendar[]): Set<string> {
  const names = calendars.map((calendar) => calendar.summary);
  return new Set(names.filter((name, index) => names.indexOf(name) !== index));
}

export type CalendarView = {
  preferences: CalendarPreferences;
  /** Every connected calendar, for settings and the calendar picker. */
  calendars: Calendar[];
  /** The calendars the person has not hidden. */
  visible: Calendar[];
  /** Calendars a new event can go to: visible ones first, then hidden. */
  writable: Calendar[];
  /** calendarKey → calendar, over every connected calendar. */
  byKey: Map<string, Calendar>;
  /** Events on visible calendars, live (not deleted or cancelled), without
   *  linked copies, sorted by start. */
  events: CalendarEvent[];
};

/** Everything a calendar screen shows, from the store's slices. */
export function calendarView(state: {
  accounts: Record<string, AccountLike>;
  calendars: Record<string, Calendar>;
  events: Record<string, CalendarEvent>;
  clientState: Record<string, unknown>;
}): CalendarView {
  const preferences = calendarPrefsOf(state.clientState);
  const calendars = connectedCalendars(state.calendars, state.accounts);
  const visible = calendars.filter((c) => calendarVisible(c, preferences));
  const writable = [
    ...visible.filter(writableCalendar),
    ...calendars.filter((c) => writableCalendar(c) && !visible.includes(c)),
  ];
  const byKey = new Map(
    calendars.map((c) => [calendarKey(c.account_id, c.google_id), c]),
  );
  const visibleKeys = new Set(
    visible.map((c) => calendarKey(c.account_id, c.google_id)),
  );
  const live = Object.values(state.events).filter(
    (event) =>
      !event.deleted &&
      event.status !== "cancelled" &&
      visibleKeys.has(calendarKey(event.account_id, event.calendar_google_id)),
  );
  const events = withoutCopies(live, calendars).sort(compareEvents);
  return { preferences, calendars, visible, writable, byKey, events };
}

/** The calendar an event belongs to, if it is connected. */
export function eventCalendar(
  view: Pick<CalendarView, "byKey">,
  event: Pick<CalendarEvent, "account_id" | "calendar_google_id">,
): Calendar | undefined {
  return view.byKey.get(calendarKey(event.account_id, event.calendar_google_id));
}

export function compareEvents(a: CalendarEvent, b: CalendarEvent): number {
  return (
    a.start - b.start ||
    a.end - b.end ||
    a.summary.localeCompare(b.summary) ||
    a._id.localeCompare(b._id)
  );
}

/** An event by its row id, or by the client id it was created with: a
 *  screen opened on a new event keeps finding it after the server row
 *  replaces the local one. */
export function findEvent(
  events: Record<string, CalendarEvent>,
  id: string | null | undefined,
): CalendarEvent | undefined {
  if (!id) return undefined;
  const row = events[id];
  if (row) return row;
  for (const key in events) if (events[key].client_id === id) return events[key];
  return undefined;
}

/** Day keys from `from` through `to`, inclusive. */
export function dayRange(from: string, to: string): string[] {
  const days: string[] = [];
  for (let day = from; day <= to && days.length < 1000; day = addCalendarDays(day, 1))
    days.push(day);
  return days;
}

/** The seven days of the week holding `day`. weekStartsOn: 0 Sunday … 6. */
export function weekDays(day: string, weekStartsOn = 0): string[] {
  const offset = (new Date(localDayStart(day)).getDay() - weekStartsOn + 7) % 7;
  const first = addCalendarDays(day, -offset);
  return Array.from({ length: 7 }, (_, i) => addCalendarDays(first, i));
}

/** The weeks a month grid shows for `month` ("YYYY-MM"): whole weeks from
 *  the one holding the 1st to the one holding the last day (4 to 6 rows). */
export function monthGrid(month: string, weekStartsOn = 0): string[][] {
  const first = `${month}-01`;
  const weeks: string[][] = [];
  let week = weekDays(first, weekStartsOn);
  while (week[0].slice(0, 7) <= month && weeks.length < 6) {
    weeks.push(week);
    week = weekDays(addCalendarDays(week[6], 1), weekStartsOn);
  }
  return weeks;
}

/** Events per day over `days`, each day sorted all-day first, then by start
 *  (eventsForDay's order). A multi-day event appears on every day it covers. */
export function eventsByDay(
  events: CalendarEvent[],
  days: string[],
): Record<string, CalendarEvent[]> {
  const out: Record<string, CalendarEvent[]> = {};
  for (const day of days) out[day] = [];
  // Each day's bounds once, local for timed events and UTC for all-day
  // ones (eventOnDay's rule), in day order so both rise with the index.
  const keys = Object.keys(out)
    .filter((day) => Number.isFinite(utcDayStamp(day)))
    .sort();
  if (!keys.length) return out;
  const localStart = keys.map((day) => localDayStart(day));
  const localEnd = keys.map((day) => localDayStart(addCalendarDays(day, 1)));
  const utcStart = keys.map((day) => utcDayStamp(day));
  const utcEnd = keys.map((day) => utcDayStamp(addCalendarDays(day, 1)));
  const buckets = keys.map((day) => out[day]);
  for (const event of events) {
    if (event.deleted || event.status === "cancelled" || event.end < event.start) continue;
    // A zero-length event is a point on the day it starts (eventOnDay's rule).
    const end = Math.max(event.end, event.start + 1);
    const starts = event.all_day ? utcStart : localStart;
    const ends = event.all_day ? utcEnd : localEnd;
    // The first day ending after the event starts, then every day from there
    // that starts before it ends.
    let lo = 0;
    let hi = keys.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (ends[mid] > event.start) hi = mid;
      else lo = mid + 1;
    }
    for (let i = lo; i < keys.length && starts[i] < end; i++) buckets[i].push(event);
  }
  for (const bucket of buckets) if (bucket.length > 1) bucket.sort(compareDayEvents);
  return out;
}

/** An agenda: `count` days from `from`, each with its events. */
export function agendaDays(
  events: CalendarEvent[],
  from: string,
  count: number,
): Array<{ day: string; events: CalendarEvent[] }> {
  const days = Array.from({ length: count }, (_, i) => addCalendarDays(from, i));
  const byDay = eventsByDay(events, days);
  return days.map((day) => ({ day, events: byDay[day] }));
}

/** Wall-clock minutes since local midnight of `day` (0…1440), so a timeline
 *  stays right across a clock change. */
export function minuteOfDay(stamp: number, day: string): number {
  const start = localDayStart(day);
  const end = localDayStart(addCalendarDays(day, 1));
  if (stamp <= start) return 0;
  if (stamp >= end) return DAY_MINUTES;
  const date = new Date(stamp);
  return date.getHours() * 60 + date.getMinutes() + date.getSeconds() / 60;
}

export type TimelineItem = {
  event: CalendarEvent;
  /** Minutes from local midnight where the block starts and ends, clipped
   *  to the day. */
  startMinute: number;
  endMinute: number;
  /** 0-based column and how many columns its overlap group has. */
  column: number;
  columns: number;
  /** Columns the block can widen into to its right (1 = its own only). */
  span: number;
  /** Continues from the previous day / into the next day. */
  continuesBefore: boolean;
  continuesAfter: boolean;
};

export type DayLayout = { allDay: CalendarEvent[]; timed: TimelineItem[] };

/** A day timeline: all-day events apart, timed events placed in side by side
 *  columns where they overlap. Blocks shorter than `minMinutes` count as
 *  that long when deciding overlap, matching how tall they draw. */
export function dayLayout(
  events: CalendarEvent[],
  day: string,
  minMinutes = 20,
): DayLayout {
  const todays = eventsForDay(events, day);
  const allDay = todays.filter((e) => e.all_day);
  const dayStart = localDayStart(day);
  const dayEnd = localDayStart(addCalendarDays(day, 1));
  const items: TimelineItem[] = todays
    .filter((e) => !e.all_day)
    .map((event) => ({
      event,
      startMinute: minuteOfDay(event.start, day),
      endMinute: minuteOfDay(event.end, day),
      column: 0,
      columns: 1,
      span: 1,
      continuesBefore: event.start < dayStart,
      continuesAfter: event.end > dayEnd,
    }))
    .sort(
      (a, b) =>
        a.startMinute - b.startMinute ||
        b.endMinute - a.endMinute ||
        compareEvents(a.event, b.event),
    );
  const visualEnd = (item: TimelineItem) =>
    Math.max(item.endMinute, item.startMinute + minMinutes);
  const overlaps = (a: TimelineItem, b: TimelineItem) =>
    a.startMinute < visualEnd(b) && b.startMinute < visualEnd(a);
  // Groups of transitively overlapping blocks share a column count.
  let group: TimelineItem[] = [];
  let groupEnd = -1;
  const settle = () => {
    const columns = group.reduce((max, item) => Math.max(max, item.column + 1), 1);
    for (const item of group) {
      item.columns = columns;
      let span = 1;
      while (
        item.column + span < columns &&
        !group.some((other) => other.column === item.column + span && overlaps(item, other))
      )
        span++;
      item.span = span;
    }
    group = [];
    groupEnd = -1;
  };
  for (const item of items) {
    if (group.length && item.startMinute >= groupEnd) settle();
    const taken = new Set(group.filter((other) => overlaps(item, other)).map((o) => o.column));
    let column = 0;
    while (taken.has(column)) column++;
    item.column = column;
    group.push(item);
    groupEnd = Math.max(groupEnd, visualEnd(item));
  }
  if (group.length) settle();
  return { allDay, timed: items };
}

export type NextMeeting = { event: CalendarEvent; live: boolean };

/** The meeting happening now or next: a timed event not declined, ending
 *  after `now` and starting within `horizonMs`. An event in progress wins
 *  over one about to start only until the next one is under 5 minutes away. */
export function nextMeeting(
  events: CalendarEvent[],
  now = Date.now(),
  horizonMs = 24 * 60 * MINUTE,
): NextMeeting | null {
  const candidates = events
    .filter(
      (e) =>
        !e.all_day &&
        !e.deleted &&
        e.status !== "cancelled" &&
        e.my_response !== "declined" &&
        e.end > now &&
        e.start <= now + horizonMs,
    )
    .sort(compareEvents);
  const live = candidates.filter((e) => e.start <= now);
  const upcoming = candidates.find((e) => e.start > now);
  if (upcoming && (!live.length || upcoming.start - now <= 5 * MINUTE))
    return { event: upcoming, live: false };
  return live.length ? { event: live[live.length - 1], live: true } : null;
}

export type EventWriteState = "error" | "pending" | null;

/** Whether an event has a change that failed (error) or has not reached
 *  Google yet (pending): a local write still waiting for its server echo, or
 *  a server write still queued for Google. */
export function eventWriteState(
  event: CalendarEvent,
  pending: Record<string, unknown> = {},
): EventWriteState {
  if (event.write_error) return "error";
  if (event.pending_outbound) return "pending";
  const prefix = `events:${event._id}`;
  for (const key in pending)
    if (key === prefix || key.startsWith(`${prefix}:`)) return "pending";
  return null;
}

/** A created event the server has not accepted yet: its row is still the
 *  local one, keyed by its client id. */
export function isLocalEvent(event: CalendarEvent): boolean {
  return !!event.client_id && event._id === event.client_id;
}

/** A created event that was refused: the server holds no row for it, so a
 *  change to it is a fresh create (the store's resendLocalEvent), never an
 *  update of a row that does not exist. A refused edit of a local row whose
 *  create went through (its echo not here yet) is not one: sending the
 *  create again would make a second event. */
export function unsavedEvent(event: CalendarEvent): boolean {
  return isLocalEvent(event) && !!event.write_error && event.write_refused !== "change";
}

/** What went wrong with an event's last write, and what the person can do
 *  about it. "unsaved": a create the server refused, which exists only on
 *  this device (retry or discard). "refused": an edit, reply or delete the
 *  server refused and already rolled back, so resending would be refused the
 *  same way (dismiss). "google": Google's own error on a synced change, which
 *  the server queue can retry. Null when the event has no write error. */
export function eventWriteProblem(
  event: CalendarEvent,
): "unsaved" | "refused" | "google" | null {
  if (unsavedEvent(event)) return "unsaved";
  if (!event.write_error) return null;
  return event.write_refused ? "refused" : "google";
}

/** The day an event belongs to for navigation: its UTC date when all day,
 *  its local start day otherwise. */
export function eventDay(event: Pick<CalendarEvent, "start" | "all_day">): string {
  return event.all_day
    ? new Date(event.start).toISOString().slice(0, 10)
    : localDayKey(event.start);
}
