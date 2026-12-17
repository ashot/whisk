import type {
  Calendar,
  CalendarEvent,
  CalendarEventInput,
} from "@mail/shared/src/lib/calendarTypes";
import {
  addCalendarDays,
  calendarGuests,
  localDateTime,
  localDayKey,
  localDayStart,
  utcDayStamp,
  writableCalendar,
} from "@mail/shared/src/lib/calendar";
import { parseWhen } from "./when";

export function pickCalendar(
  calendars: Calendar[],
  accountId: string,
  wanted?: string,
): Calendar {
  const rows = calendars.filter(
    (c) => c.account_id === accountId && writableCalendar(c),
  );
  const matches = wanted
    ? rows.filter(
        (c) =>
          c.google_id === wanted ||
          c._id === wanted ||
          c.summary.toLowerCase() === wanted.toLowerCase(),
      )
    : rows.filter((c) => c.primary);
  if (matches.length === 1) return matches[0];
  if (!wanted && rows.length === 1) return rows[0];
  throw new Error(
    rows.length
      ? `Choose a writable calendar with --calendar <id or name>: ${rows.map((c) => `${c.summary} (${c.google_id})`).join(", ")}`
      : "No writable calendar. Connect Calendar in Whisk first.",
  );
}

export type EventOptions = {
  start: string;
  end?: string;
  duration?: string;
  allDay?: boolean;
  guests?: string;
  location?: string;
  notes?: string;
};

function eventWhen(value: string, now: number): number {
  const raw = value.trim().replace(/^(?:(?:in|at|on)\s+)+/i, "");
  if (/^\d{4}-/.test(raw)) {
    const date = raw.slice(0, 10);
    if (!Number.isFinite(utcDayStamp(date))) return NaN;
    if (raw.length === 10) return localDayStart(date);
    const local = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})$/.exec(raw);
    if (local) return localDateTime(local[1], local[2]);
    if (
      !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/i.test(
        raw,
      )
    )
      return NaN;
    return Date.parse(raw);
  }
  return parseWhen(raw, now, true) ?? NaN;
}

export type EventTimes = { start: number; end: number; all_day: boolean };

function eventTimes(
  opts: Partial<EventOptions>,
  now: number,
  current?: EventTimes,
): EventTimes {
  if (opts.end && opts.duration)
    throw new Error("Use --end or --duration, not both.");
  const allDay = opts.allDay ?? current?.all_day ?? false;
  if (allDay && opts.duration)
    throw new Error(
      "All-day events use date-only --start and exclusive --end, not --duration.",
    );
  const kept = current?.all_day === allDay ? current : undefined;
  if (!opts.start && !kept)
    throw new Error("Give --start when switching between all-day and timed.");
  const start = opts.start
    ? allDay
      ? utcDayStamp(opts.start)
      : eventWhen(opts.start, now)
    : kept!.start;
  const duration = opts.duration ? /^(\d+)(m|h)$/.exec(opts.duration) : null;
  if (opts.duration && (!duration || Number(duration[1]) <= 0))
    throw new Error("Duration must be positive: 30m or 2h.");
  const length = kept ? kept.end - kept.start : allDay ? 86_400_000 : 30 * 60_000;
  const end = opts.end
    ? allDay
      ? utcDayStamp(opts.end)
      : eventWhen(opts.end, now)
    : duration
      ? start + Number(duration[1]) * (duration[2] === "h" ? 60 : 1) * 60_000
      : start + length;
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start)
    throw new Error(
      "Use valid dates and an end after the start. Local times follow this computer’s timezone; ISO offsets are supported.",
    );
  return { start, end, all_day: allDay };
}

function title(value: string): string {
  if (!value.trim() || value.trim().length > 500)
    throw new Error("Title must be 1–500 characters.");
  return value.trim();
}

function guests(value: string): string[] {
  const attendees = calendarGuests(value);
  if (!attendees)
    throw new Error("Give up to 100 valid guest emails, separated by commas.");
  return attendees;
}

function checkText(opts: { location?: string; notes?: string }) {
  if ((opts.location?.length ?? 0) > 1000 || (opts.notes?.length ?? 0) > 20000)
    throw new Error(
      "Location is limited to 1,000 characters; notes to 20,000.",
    );
}

export function eventInput(
  summary: string,
  calendar: Calendar,
  opts: EventOptions,
  now = Date.now(),
): CalendarEventInput {
  const name = title(summary);
  const times = eventTimes({ ...opts, allDay: !!opts.allDay }, now);
  const attendees = guests(opts.guests ?? "");
  checkText(opts);
  return {
    account_id: calendar.account_id,
    calendar_google_id: calendar.google_id,
    summary: name,
    ...times,
    attendees,
    ...(opts.location ? { location: opts.location } : {}),
    ...(opts.notes ? { description: opts.notes } : {}),
  };
}

export type EditOptions = Partial<EventOptions> & {
  title?: string;
  timed?: boolean;
  addGuests?: string;
  removeGuests?: string;
};

export function eventPatch(
  event: CalendarEvent,
  opts: EditOptions,
  now = Date.now(),
): Partial<CalendarEventInput> {
  if (opts.allDay && opts.timed)
    throw new Error("Use --all-day or --timed, not both.");
  if (opts.guests !== undefined && (opts.addGuests || opts.removeGuests))
    throw new Error("Use --guests to replace the list, or --add-guests/--remove-guests, not both.");
  const patch: Partial<CalendarEventInput> = {};
  if (opts.title !== undefined) patch.summary = title(opts.title);
  if (opts.start || opts.end || opts.duration || opts.allDay || opts.timed)
    Object.assign(
      patch,
      eventTimes(
        { ...opts, allDay: opts.allDay ? true : opts.timed ? false : undefined },
        now,
        event,
      ),
    );
  checkText(opts);
  if (opts.location !== undefined) patch.location = opts.location;
  if (opts.notes !== undefined) patch.description = opts.notes;
  if (opts.guests !== undefined) patch.attendees = guests(opts.guests);
  if (opts.addGuests || opts.removeGuests) {
    const drop = new Set(guests(opts.removeGuests ?? ""));
    const next = [
      ...event.attendees.map((a) => a.email.toLowerCase()),
      ...guests(opts.addGuests ?? ""),
    ].filter((email) => !drop.has(email));
    patch.attendees = guests(next.join(","));
  }
  if (!Object.keys(patch).length)
    throw new Error(
      "Nothing to change: give --title, --start, --end, --duration, --all-day, --timed, --location, --notes or guests.",
    );
  return patch;
}

const RESPONSES: Record<string, "accepted" | "tentative" | "declined"> = {
  yes: "accepted",
  accept: "accepted",
  accepted: "accepted",
  maybe: "tentative",
  tentative: "tentative",
  no: "declined",
  decline: "declined",
  declined: "declined",
};

export function rsvpResponse(value: string) {
  const response = RESPONSES[value.toLowerCase()];
  if (!response) throw new Error("Answer yes, maybe or no.");
  return response;
}

export function dayKey(value: string, now = Date.now()): string {
  const raw = value.trim().toLowerCase();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    if (!Number.isFinite(utcDayStamp(raw))) throw new Error(`Not a date: ${value}`);
    return raw;
  }
  if (raw === "today") return localDayKey(now);
  if (raw === "yesterday") return addCalendarDays(localDayKey(now), -1);
  const at = parseWhen(raw, now);
  if (at === null) throw new Error(`Not a date: ${value}. Use YYYY-MM-DD, today, tomorrow, fri…`);
  return localDayKey(at);
}

export function findEvent<T extends CalendarEvent>(events: T[], id: string): T {
  const matches = events.filter(
    (e) => !e.deleted && (e._id === id || e.google_id === id || e.client_id === id),
  );
  if (matches.length === 1) return matches[0];
  throw new Error(
    matches.length
      ? `${id} matches ${matches.length} events (one per account or calendar); narrow it with --account.`
      : `No event ${id}. whisk cal list shows ids.`,
  );
}
