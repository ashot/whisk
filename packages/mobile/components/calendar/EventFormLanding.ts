// Where the calendar should land after the composer saves: the saved event's
// start day and minute. The composer writes it; the calendar screen takes it
// the next time it comes into focus (straight after a new event, or once the
// event detail closes after an edit), selects that day and scrolls to the
// event. Screen state only, like the selected day; the event itself is
// already in the store.

import { mailStore } from "@mail/shared/src/store/mailStore";
import { calendarKey, calendarPrefsOf, calendarVisible } from "@mail/shared/src/lib/calendar";
import type { Calendar } from "@mail/shared/src/lib/calendarTypes";

export type CalendarLanding = { day: string; minute: number | null };

// A landing nobody took within this long (the composer was opened from
// outside the calendar) is stale and dropped.
const FRESH_MS = 5 * 60_000;

let pending: (CalendarLanding & { at: number }) | null = null;

/** Remember the saved event's place: its start day (YYYY-MM-DD) and, for a
 *  timed event, its start time ("HH:MM"). */
export function landCalendarOn(day: string, time: string | null): void {
  const [h, m] = (time ?? "").split(":").map(Number);
  const minute = time && Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
  pending = { day, minute, at: Date.now() };
}

/** The pending landing, once. */
export function takeCalendarLanding(): CalendarLanding | null {
  const next = pending;
  pending = null;
  if (!next || Date.now() - next.at > FRESH_MS) return null;
  return { day: next.day, minute: next.minute };
}

/** Shows the calendar a saved event went to, when it is hidden, so the
 *  event is there when the calendar lands on its day. Leaves the
 *  preference alone when it is already shown. */
export function revealCalendar(accountId: string, calendarGoogleId: string): void {
  const store = mailStore.getState() as any;
  const key = calendarKey(accountId, calendarGoogleId);
  const calendar = (Object.values(store.calendars ?? {}) as Calendar[]).find(
    (row) => row.account_id === accountId && row.google_id === calendarGoogleId && !row.deleted,
  );
  if (!calendar || calendarVisible(calendar, calendarPrefsOf(store.clientState))) return;
  store.setCalendarHidden(key, false);
}
