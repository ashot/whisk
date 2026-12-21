import type { SeriesInfo } from "./recurrence";

export type Calendar = {
  _id: string;
  account_id: string;
  google_id: string;
  summary: string;
  description?: string;
  color?: string;
  foreground?: string;
  primary?: boolean;
  selected?: boolean;
  access_role: string;
  time_zone?: string;
  updated_at: number;
  deleted?: boolean;
};

export type CalendarResponse =
  | "accepted"
  | "tentative"
  | "declined"
  | "needsAction";

export type CalendarEvent = {
  _id: string;
  account_id: string;
  calendar_google_id: string;
  google_id: string;
  client_id?: string;
  ical_uid?: string;
  summary: string;
  description?: string;
  location?: string;
  start: number;
  end: number;
  all_day: boolean;
  status: "confirmed" | "tentative" | "cancelled";
  html_link?: string;
  conference_url?: string;
  /** The meeting Google attached itself (a Meet link or a conferencing
   *  add-on), as opposed to a link found in the location or notes. */
  native_conference_url?: string;
  attendees: Array<{
    email: string;
    name?: string;
    response_status?: string;
    self?: boolean;
    organizer?: boolean;
    optional?: boolean;
  }>;
  organizer?: { email: string; name?: string; self?: boolean };
  my_response?: CalendarResponse;
  recurring_event_id?: string;
  recurring?: boolean;
  /** An occurrence's series: its recurrence lines and first occurrence. */
  series?: SeriesInfo;
  /** Google id of the calendar this event copies (Notion Calendar links). */
  source_calendar?: string;
  pending_outbound?: string;
  write_error?: string;
  /** Set on this device when the server refused the write outright (no
   *  permission, invalid change): it was rolled back, so there is nothing
   *  to send again. Says which write: "create" when the event itself was
   *  refused, "change" for an edit, reply or delete of it. Absent when
   *  write_error is Google's, which can retry. */
  write_refused?: "create" | "change";
  updated_at: number;
  deleted?: boolean;
};

export type CalendarPreferences = {
  hiddenCalendars?: string[];
  meetings?: { enabled?: boolean; minutesBefore?: number };
};

export type CalendarMobileView = "list" | "day" | "month";

/** How tightly the web timeline draws a day, tightest first: one-line rows,
 *  the default rows, and rows sized to their duration on an hour scale. */
export type CalendarZoom = "compact" | "comfortable" | "scaled";
export const CALENDAR_ZOOMS: readonly CalendarZoom[] = ["compact", "comfortable", "scaled"];

export type CalendarEventInput = {
  account_id: string;
  calendar_google_id: string;
  summary: string;
  description?: string;
  location?: string;
  start: number;
  end: number;
  all_day: boolean;
  attendees?: string[];
  /** One RRULE line: the event repeats (shared lib/recurrence). */
  recurrence?: string[];
  /** The zone a timed series repeats in; set with recurrence. */
  time_zone?: string;
};
