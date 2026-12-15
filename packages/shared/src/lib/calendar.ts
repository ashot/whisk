import type {
  Calendar,
  CalendarEvent,
  CalendarPreferences,
} from "./calendarTypes";

const MINUTE = 60_000;
const pad = (n: number) => String(n).padStart(2, "0");

/** The window the server keeps synced around now, in days: 14 back and 62
 *  ahead. Mirrors WINDOW_PAST_MS / WINDOW_FUTURE_MS in
 *  convex/calendar/sync.ts. */
export const CALENDAR_SYNC_PAST_DAYS = 14;
export const CALENDAR_SYNC_FUTURE_DAYS = 62;

export function calendarKey(accountId: string, googleId: string): string {
  return `${accountId}:${googleId}`;
}

export function localDayKey(value: number | Date = Date.now()): string {
  const date = new Date(value);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function utcDayStamp(key: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return NaN;
  const stamp = Date.parse(`${key}T00:00:00.000Z`);
  return Number.isFinite(stamp) &&
    new Date(stamp).toISOString().slice(0, 10) === key
    ? stamp
    : NaN;
}

export function localDayStart(key: string): number {
  if (!Number.isFinite(utcDayStamp(key))) return NaN;
  const [year, month, day] = key.split("-").map(Number);
  const date = new Date(0);
  date.setFullYear(year, month - 1, day);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

export function addCalendarDays(key: string, count: number): string {
  const date = new Date(localDayStart(key));
  date.setDate(date.getDate() + count);
  return localDayKey(date);
}

export function localDateTime(day: string, time: string): number {
  if (!Number.isFinite(utcDayStamp(day)) || !/^\d{2}:\d{2}$/.test(time))
    return NaN;
  const [hour, minute] = time.split(":").map(Number);
  if (hour > 23 || minute > 59) return NaN;
  const date = new Date(localDayStart(day));
  date.setHours(hour, minute, 0, 0);
  return localDayKey(date) === day &&
    date.getHours() === hour &&
    date.getMinutes() === minute
    ? date.getTime()
    : NaN;
}

export function localTimeInput(stamp: number): string {
  const date = new Date(stamp);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function eventOnDay(event: CalendarEvent, day: string): boolean {
  if (event.deleted || event.status === "cancelled" || event.end < event.start)
    return false;
  const start = event.all_day ? utcDayStamp(day) : localDayStart(day);
  const end = event.all_day
    ? utcDayStamp(addCalendarDays(day, 1))
    : localDayStart(addCalendarDays(day, 1));
  // A zero-length event (a reminder, a deadline) is a point on the day it
  // starts.
  return event.start < end && (event.end > start || event.start >= start);
}

/** A day's order: all-day events first, then by start, end, title, id. */
export function compareDayEvents(a: CalendarEvent, b: CalendarEvent): number {
  return (
    Number(b.all_day) - Number(a.all_day) ||
    a.start - b.start ||
    a.end - b.end ||
    a.summary.localeCompare(b.summary) ||
    a._id.localeCompare(b._id)
  );
}

export function eventsForDay(
  events: CalendarEvent[],
  day: string,
): CalendarEvent[] {
  return events.filter((event) => eventOnDay(event, day)).sort(compareDayEvents);
}

export type FreeSlot = { start: number; end: number };

export function freeSlots(
  events: CalendarEvent[],
  day: string,
  now = Date.now(),
): FreeSlot[] {
  const start = localDateTime(day, "09:00");
  const end = localDateTime(day, "18:00");
  let cursor =
    day === localDayKey(now)
      ? Math.max(start, Math.ceil(now / (30 * MINUTE)) * 30 * MINUTE)
      : start;
  const slots: FreeSlot[] = [];
  for (const event of eventsForDay(events, day)) {
    if (
      event.all_day ||
      event.my_response === "declined" ||
      event.end <= cursor ||
      event.start >= end
    )
      continue;
    if (event.start - cursor >= 15 * MINUTE)
      slots.push({ start: cursor, end: Math.min(event.start, end) });
    cursor = Math.max(cursor, event.end);
  }
  if (end - cursor >= 15 * MINUTE) slots.push({ start: cursor, end });
  return slots;
}

// Minutes of a day covered by timed events the user hasn't declined, with
// overlaps counted once.
export function bookedMinutes(events: CalendarEvent[], day: string): number {
  const dayStart = localDayStart(day);
  const dayEnd = localDayStart(addCalendarDays(day, 1));
  let cursor = dayStart;
  let total = 0;
  for (const event of eventsForDay(events, day)) {
    if (event.all_day || event.my_response === "declined") continue;
    const start = Math.max(event.start, cursor);
    const end = Math.min(event.end, dayEnd);
    if (end > start) total += end - start;
    cursor = Math.max(cursor, end);
  }
  return Math.round(total / MINUTE);
}

export function defaultEventTime(
  day: string,
  events: CalendarEvent[],
  now = Date.now(),
): FreeSlot {
  const slot = freeSlots(events, day, now)[0];
  if (slot)
    return {
      start: slot.start,
      end: Math.min(slot.end, slot.start + 30 * MINUTE),
    };
  const start =
    day === localDayKey(now)
      ? (Math.floor(now / (30 * MINUTE)) + 1) * 30 * MINUTE
      : localDateTime(day, "09:00");
  return { start, end: start + 30 * MINUTE };
}

export function writableCalendar(calendar: Calendar): boolean {
  return (
    !calendar.deleted && ["owner", "writer"].includes(calendar.access_role)
  );
}

export function editableEvent(
  event: CalendarEvent,
  calendar: Calendar,
): boolean {
  return (
    writableCalendar(calendar) &&
    !event.deleted &&
    event.status !== "cancelled" &&
    !event.recurring &&
    (event.organizer?.self === true ||
      event.organizer?.email === calendar.google_id)
  );
}

export function calendarVisible(
  calendar: Calendar,
  prefs: CalendarPreferences,
): boolean {
  if (calendar.deleted) return false;
  return prefs.hiddenCalendars === undefined
    ? calendar.selected !== false
    : !prefs.hiddenCalendars.includes(
        calendarKey(calendar.account_id, calendar.google_id),
      );
}

/** Drops events that copy a calendar the person has connected. Linking tools
 *  like Notion Calendar write a "Busy" copy of each event into the other
 *  calendars and can leave it behind after the original is deleted; with the
 *  original's calendar here, the copy only duplicates it or outlives it. */
export function withoutCopies<T extends CalendarEvent>(
  events: T[],
  calendars: Calendar[],
): T[] {
  const connected = new Set(
    calendars.filter((c) => !c.deleted).map((c) => c.google_id),
  );
  return events.filter(
    (e) => !e.source_calendar || !connected.has(e.source_calendar),
  );
}

export function calendarPreferences(value: unknown): CalendarPreferences {
  if (!value || typeof value !== "object") return {};
  const input = value as CalendarPreferences;
  return {
    hiddenCalendars: Array.isArray(input.hiddenCalendars)
      ? input.hiddenCalendars.filter(
          (key): key is string => typeof key === "string",
        )
      : undefined,
    meetings:
      input.meetings && typeof input.meetings === "object"
        ? input.meetings
        : undefined,
  };
}

/** The calendar preferences out of client state (the store's clientState,
 *  or the server's client_state row). Hidden calendars and meeting alerts
 *  each have their own key, calendarHidden and calendarMeetings, so two
 *  devices changing different ones never write back each other's stale
 *  copy. Older builds kept both inside the one `calendar` object, which is
 *  read for whichever key is still unset. A local write lands at the top of
 *  client state and the server echo folds it into `prefs`; either is
 *  current. */
export function calendarPrefsOf(state: Record<string, any> | null | undefined): CalendarPreferences {
  const legacy = calendarPreferences(state?.calendar);
  const own = (key: string) => state?.[key] ?? state?.prefs?.[key];
  return calendarPreferences({
    hiddenCalendars: own("calendarHidden") ?? legacy.hiddenCalendars,
    meetings: own("calendarMeetings") ?? legacy.meetings,
  });
}

/** `new URL` that answers null instead of throwing. `URL.parse` would do,
 *  but React Native's Hermes has no `URL.parse`, and this file runs on the
 *  phone too. */
function parseUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

export function safeCalendarUrl(value: string | undefined): string | null {
  if (!value || !/^https?:\/\//i.test(value)) return null;
  const parsed = parseUrl(value);
  return parsed &&
    !parsed.username &&
    !parsed.password &&
    ["https:", "http:"].includes(parsed.protocol)
    ? parsed.href
    : null;
}

export function eventDuration(
  event: Pick<CalendarEvent, "start" | "end">,
): string {
  const minutes = Math.round((event.end - event.start) / MINUTE);
  const hours = Math.floor(minutes / 60);
  return hours
    ? `${hours}h${minutes % 60 ? ` ${minutes % 60}m` : ""}`
    : `${minutes}m`;
}

export function eventTimeLabel(event: CalendarEvent, day?: string): string {
  if (event.all_day) return "All day";
  const formatter = new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
  const start = day ? Math.max(event.start, localDayStart(day)) : event.start;
  return formatter.format(start);
}

export function calendarGuests(value: string): string[] | null {
  const emails = value
    .split(/[,;\n]+/)
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
  if (
    emails.length > 100 ||
    emails.some(
      (email) =>
        email.length > 254 ||
        !/^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(email),
    )
  )
    return null;
  return [...new Set(emails)];
}

const MEETING_PROVIDERS: Array<[RegExp, string]> = [
  [/(^|\.)meet\.google\.com$/, "Google Meet"],
  [/(^|\.)zoom\.(us|com)$/, "Zoom"],
  [/(^|\.)teams\.(microsoft|live)\.com$/, "Teams"],
  [/(^|\.)webex\.com$/, "Webex"],
  [/(^|\.)whereby\.com$/, "Whereby"],
  [/(^|\.)around\.co$/, "Around"],
];

/** The product a join link opens, so the button can say where it goes. */
export function meetingProvider(url: string | null | undefined): string | null {
  const host = url ? parseUrl(url)?.hostname.toLowerCase() : undefined;
  if (!host) return null;
  return MEETING_PROVIDERS.find(([pattern]) => pattern.test(host))?.[1] ?? null;
}

/** The link that joins an event's call: its conference, else a pasted
 *  location link whose host is a known meeting product. A restaurant's site
 *  in the location field is a place, not a call. */
export function eventJoinUrl(
  event: Pick<CalendarEvent, "conference_url" | "location">,
): string | null {
  const conference = safeCalendarUrl(event.conference_url);
  if (conference) return conference;
  const location = safeCalendarUrl(event.location?.trim());
  return location && meetingProvider(location) ? location : null;
}

function hexChannels(color: string): [number, number, number] | null {
  const hex = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim())?.[1];
  if (!hex) return null;
  const full = hex.length === 3 ? hex.replace(/./g, (c) => c + c) : hex;
  const n = parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrastRatio(a: [number, number, number], b: [number, number, number]): number {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** A calendar color fit to the page it marks: Google's pale pastels (light
 *  blue, banana) vanish as a dot or a border on a light page, so a color
 *  under `minContrast` against `background` is mixed toward `ink` in small
 *  steps until it reads. Colors that already read, and anything that is not
 *  a hex color, come back unchanged. */
export function legibleCalendarColor(
  color: string,
  background: string,
  ink: string,
  minContrast = 3,
): string {
  const base = hexChannels(color);
  const page = hexChannels(background);
  const toward = hexChannels(ink);
  if (!base || !page || !toward || contrastRatio(base, page) >= minContrast) return color;
  let mixed = base;
  for (let step = 1; step <= 20; step++) {
    const weight = step / 20;
    mixed = base.map((channel, i) => Math.round(channel + (toward[i] - channel) * weight)) as [number, number, number];
    if (contrastRatio(mixed, page) >= minContrast) break;
  }
  return `#${mixed.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

/** Where a timed event sits relative to now, in a few words. */
export function eventRelative(
  event: Pick<CalendarEvent, "start" | "end" | "all_day">,
  now = Date.now(),
): string | null {
  if (event.all_day) {
    // All-day rows span UTC dates [start, end); they read against today's
    // local date, the way the grid places them.
    // A zero-length row still covers its start day, as eventsByDay and
    // eventWhen treat it, so the span is at least one day.
    const today = localDayKey(now);
    const first = new Date(event.start).toISOString().slice(0, 10);
    const after = new Date(Math.max(event.end, event.start + 24 * 60 * MINUTE)).toISOString().slice(0, 10);
    if (after <= today) return "Ended";
    if (first <= today) {
      // Inside a multi-day span it says which day this is, as the list row does.
      const days = Math.round((utcDayStamp(after) - utcDayStamp(first)) / (24 * 60 * MINUTE));
      if (days <= 1) return "Today";
      const day = Math.round((utcDayStamp(today) - utcDayStamp(first)) / (24 * 60 * MINUTE)) + 1;
      return `Day ${day} of ${days}`;
    }
    const ahead = Math.round((utcDayStamp(first) - utcDayStamp(today)) / (24 * 60 * MINUTE));
    return ahead === 1 ? "Tomorrow" : `In ${ahead} days`;
  }
  if (event.end <= now) return "Ended";
  if (event.start <= now)
    // Rounded up: a meeting with seconds to go still has "1m left", never "0m".
    return `Now · ${eventDuration({ start: 0, end: Math.ceil((event.end - now) / MINUTE) * MINUTE })} left`;
  const minutes = Math.round((event.start - now) / MINUTE);
  if (minutes < 1) return "Starting now";
  const days = Math.round(
    (localDayStart(localDayKey(event.start)) -
      localDayStart(localDayKey(now))) /
      (24 * 60 * MINUTE),
  );
  if (days === 1) return "Tomorrow";
  if (days > 1) return `In ${days} days`;
  return minutes < 120
    ? `In ${eventDuration({ start: 0, end: minutes * MINUTE })}`
    : `In ${Math.round(minutes / 60)}h`;
}

/** A location as it reads in a list: a pasted link shows as the meeting
 *  product or its site, never the raw URL. */
export function locationLabel(location: string | undefined): string {
  const text = location?.trim() ?? "";
  const url = safeCalendarUrl(text);
  if (!url) return text;
  return (
    meetingProvider(url) ??
    parseUrl(url)?.hostname.replace(/^www\./, "") ??
    text
  );
}

/** The keys of the calendars hidden under `prefs`, spelled out: before the
 *  person hides anything, a calendar Google marks unselected counts too. */
export function hiddenCalendarKeys(
  calendars: Calendar[],
  prefs: CalendarPreferences,
): string[] {
  return calendars
    .filter((calendar) => !calendarVisible(calendar, prefs))
    .map((calendar) => calendarKey(calendar.account_id, calendar.google_id));
}

/** A calendar write's failure as one sentence for the person. */
export function calendarErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  const uncaught = raw.match(/Uncaught \w*Error: ([^\n]+)/);
  const text = (
    uncaught
      ? uncaught[1]
      : raw
          .replace(/\[CONVEX[^\]]*\]\s*/g, "")
          .replace(/\[Request ID:[^\]]*\]\s*/g, "")
          .replace(/^Server Error\s*/, "")
          .split("\n")[0]
  ).trim();
  return text || "Could not save this event. Please try again.";
}

/** The toast after a calendar write. Online (or on a demo account) it names
 *  the outcome, since the change reaches Google in a moment. Offline it says
 *  the change is queued, because it waits in the outbox until the network is
 *  back. */
export function calendarWriteToast(
  provider: string | undefined,
  what: "Created" | "Event" | "Reply" | "Deletion" = "Event",
  online = true,
): string {
  if (online || provider === "demo") {
    if (what === "Created") return "Event added";
    if (what === "Deletion") return "Event deleted";
    if (what === "Reply") return "Reply sent";
    return "Event saved";
  }
  return `${what === "Created" ? "Event" : what} queued for Google Calendar`;
}
