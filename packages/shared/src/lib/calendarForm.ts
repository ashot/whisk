import {
  addCalendarDays,
  calendarGuests,
  calendarKey,
  localDateTime,
  localDayKey,
  localTimeInput,
  utcDayStamp,
} from "./calendar";
import type {
  CalendarEvent,
  CalendarEventInput,
} from "./calendarTypes";
import { type RepeatForm, repeatFormOf, repeatLines, sameRepeat } from "./calendarRepeat";

export type CalendarFormValues = {
  title: string;
  allDay: boolean;
  startDay: string;
  endDay: string;
  startTime: string;
  endTime: string;
  guests: string;
  location: string;
  notes: string;
};

export function calendarFormSchedule(
  form: CalendarFormValues,
  initial: CalendarFormValues,
  event?: CalendarEvent,
): Pick<CalendarEventInput, "start" | "end" | "all_day"> {
  const modeChanged = form.allDay !== initial.allDay;
  const startChanged =
    modeChanged ||
    form.startDay !== initial.startDay ||
    (!form.allDay && form.startTime !== initial.startTime);
  const endChanged =
    modeChanged ||
    form.endDay !== initial.endDay ||
    (!form.allDay && form.endTime !== initial.endTime);
  return {
    start:
      event && !startChanged
        ? event.start
        : form.allDay
          ? utcDayStamp(form.startDay)
          : localDateTime(form.startDay, form.startTime),
    end:
      event && !endChanged
        ? event.end
        : form.allDay
          ? utcDayStamp(addCalendarDays(form.endDay, 1))
          : localDateTime(form.endDay, form.endTime),
    all_day: event && !modeChanged ? event.all_day : form.allDay,
  };
}

export function calendarEditPatch(
  form: CalendarFormValues,
  initial: CalendarFormValues,
  payload: CalendarEventInput,
): Partial<CalendarEventInput> {
  const patch: Partial<CalendarEventInput> = {};
  if (form.title.trim() !== initial.title.trim())
    patch.summary = payload.summary;
  if (form.location.trim() !== initial.location.trim())
    patch.location = payload.location;
  if (form.notes.trim() !== initial.notes.trim())
    patch.description = payload.description;
  if (form.guests !== initial.guests) patch.attendees = payload.attendees;
  const modeChanged = form.allDay !== initial.allDay;
  if (
    modeChanged ||
    form.startDay !== initial.startDay ||
    (!form.allDay && form.startTime !== initial.startTime)
  )
    patch.start = payload.start;
  if (
    modeChanged ||
    form.endDay !== initial.endDay ||
    (!form.allDay && form.endTime !== initial.endTime)
  )
    patch.end = payload.end;
  if (modeChanged) patch.all_day = payload.all_day;
  return patch;
}

/** How long the form's event lasts: milliseconds when timed, extra days
 *  when all day. NaN while a field is incomplete. */
export function formLength(form: CalendarFormValues): number {
  return form.allDay
    ? Math.round(
        (utcDayStamp(form.endDay) - utcDayStamp(form.startDay)) / 86_400_000,
      )
    : localDateTime(form.endDay, form.endTime) -
        localDateTime(form.startDay, form.startTime);
}

/** Moves the start and carries the end along so the length stays the same,
 *  the way every calendar treats a new start. Typing passes through
 *  incomplete values, so the caller can supply the last length it saw. */
export function moveFormStart<T extends CalendarFormValues>(
  form: T,
  next: Pick<CalendarFormValues, "startDay"> &
    Partial<Pick<CalendarFormValues, "startTime">>,
  length = formLength(form),
): T {
  const moved = { ...form, ...next };
  if (!Number.isFinite(length) || length < 0) return moved;
  if (form.allDay)
    return Number.isFinite(utcDayStamp(moved.startDay))
      ? { ...moved, endDay: addCalendarDays(moved.startDay, length) }
      : moved;
  const start = localDateTime(moved.startDay, moved.startTime);
  if (length === 0 || !Number.isFinite(start)) return moved;
  const end = start + length;
  return { ...moved, endDay: localDayKey(end), endTime: localTimeInput(end) };
}

/** The times an all-day event takes when All day is turned off. */
const ALL_DAY_OFF_START = "09:00";
const ALL_DAY_OFF_END = "10:00";
const HOUR = 60 * 60_000;

/** Turns All day on or off. Off puts the event on its first day at the
 *  form's times, keeping their length (an hour when the times do not make
 *  one), so a two-day all-day event does not become a 25-hour meeting. */
export function setFormAllDay<T extends CalendarFormValues>(
  form: T,
  allDay: boolean,
): T {
  if (form.allDay === allDay) return form;
  if (allDay) return { ...form, allDay };
  const start = localDateTime(form.startDay, form.startTime);
  if (!Number.isFinite(start)) return { ...form, allDay };
  const sameDayLength = localDateTime(form.startDay, form.endTime) - start;
  const end = start + (sameDayLength > 0 ? sameDayLength : HOUR);
  return {
    ...form,
    allDay,
    endDay: localDayKey(end),
    endTime: localTimeInput(end),
  };
}

/** The composer's whole form: the schedule fields plus which calendar it
 *  saves to, as a calendarKey(account_id, google_id). */
export type EventFormState = CalendarFormValues & { calendar: string; repeat: RepeatForm };

/** The form a composer opens with: an existing event's values, or a blank
 *  event at `start`–`end` on the first writable calendar. All-day dates are
 *  UTC days with an exclusive end, shown as the inclusive last day. */
export function eventFormValues(
  start: number,
  end: number,
  event?: CalendarEvent,
  calendars: Array<{ account_id: string; google_id: string }> = [],
): EventFormState {
  const startDay = event?.all_day ? new Date(start).toISOString().slice(0, 10) : localDayKey(start);
  return {
    repeat: repeatFormOf(event, startDay),
    title: event?.summary ?? "",
    calendar: event
      ? calendarKey(event.account_id, event.calendar_google_id)
      : calendars[0]
        ? calendarKey(calendars[0].account_id, calendars[0].google_id)
        : "",
    allDay: event?.all_day ?? false,
    startDay: event?.all_day
      ? new Date(start).toISOString().slice(0, 10)
      : localDayKey(start),
    endDay: event?.all_day
      ? addCalendarDays(new Date(end).toISOString().slice(0, 10), -1)
      : localDayKey(end),
    // An all-day event's start and end are UTC midnights, which are no
    // time of day the person chose. Turning All day off starts from the
    // composer's default timed slot instead.
    startTime: event?.all_day ? ALL_DAY_OFF_START : localTimeInput(start),
    endTime: event?.all_day ? ALL_DAY_OFF_END : localTimeInput(end),
    guests:
      event?.attendees
        .filter((guest) => !guest.self && !guest.organizer)
        .map((guest) => guest.email)
        .join(", ") ?? "",
    location: event?.location ?? "",
    notes: event?.description ?? "",
  };
}

export type EventFormResult =
  | {
      ok: true;
      payload: CalendarEventInput;
      patch: Partial<CalendarEventInput>;
      /** The repeat rule when the person changed it: lines, or null when it
       *  no longer repeats. Absent when unchanged. */
      recurrence?: string[] | null;
    }
  | { ok: false; error: string };

/** Checks the form and builds what the store's createEvent (payload) or
 *  updateEvent (patch, only the fields the person changed) takes. The error
 *  strings are written for the person, ready to show under the form. */
export function eventFormSubmission(
  form: EventFormState,
  initial: EventFormState,
  calendars: Array<{ account_id: string; google_id: string }>,
  event?: CalendarEvent,
): EventFormResult {
  const calendar = calendars.find(
    (row) => calendarKey(row.account_id, row.google_id) === form.calendar,
  );
  if (!calendar)
    return {
      ok: false,
      error: "This calendar is no longer connected. Choose another calendar.",
    };
  if (!form.title.trim()) return { ok: false, error: "Give this event a title." };
  const attendees = calendarGuests(form.guests);
  if (attendees === null)
    return {
      ok: false,
      error:
        "Use valid email addresses, separated by commas. You can invite up to 100 guests.",
    };
  const schedule = calendarFormSchedule(form, initial, event);
  if (!Number.isFinite(schedule.start) || !Number.isFinite(schedule.end))
    return {
      ok: false,
      error:
        "Choose a valid date and time. That local time may not exist when the clocks change.",
    };
  // A zero-length event (a reminder or deadline from Google) keeps its
  // length when its times are left alone; only a time the person set must
  // end after it starts.
  const untouched =
    !!event && schedule.start === event.start && schedule.end === event.end;
  if (schedule.end < schedule.start || (schedule.end === schedule.start && !untouched))
    return { ok: false, error: "The event must end after it starts." };
  const repeat = repeatLines(form.repeat, form.startDay, schedule.all_day);
  if (!repeat.ok) return repeat;
  const repeatChanged = !event || !sameRepeat(form.repeat, initial.repeat) ||
    // A series moved to or from all day writes its rule's end the other way.
    (form.allDay !== initial.allDay && !!repeat.lines);
  const recurrence = repeatChanged ? repeat.lines : undefined;
  const payload: CalendarEventInput = {
    account_id: calendar.account_id,
    calendar_google_id: calendar.google_id,
    summary: form.title.trim(),
    start: schedule.start,
    end: schedule.end,
    all_day: schedule.all_day,
    location: form.location.trim(),
    description: form.notes.trim(),
    attendees,
    ...(!event && recurrence
      ? { recurrence, ...(schedule.all_day ? {} : { time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone }) }
      : {}),
  };
  return {
    ok: true, payload, patch: calendarEditPatch(form, initial, payload),
    ...(event && recurrence !== undefined && (recurrence !== null || event.recurring_event_id) ? { recurrence } : {}),
  };
}
