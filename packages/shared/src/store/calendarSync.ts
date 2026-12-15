import type { Calendar, CalendarEvent } from "../lib/calendarTypes";
import type { DeltaPagePayload } from "./deltaPages";
import { subscribeDeltaPages } from "./liveDeltaPages";
import { mailStore } from "./mailStore";

/** The server reads the calendar mirror follows, bound to one transport and
 *  credential by the host (web's ConvexSync client, the phone's). */
export type CalendarSource = {
  /** api.calendar.read.listCalendars */
  calendars: (update: (rows: Calendar[]) => void, failed: () => void) => () => void;
  /** api.calendar.read.listEvents, from `since` */
  events: (
    since: number,
    update: (page: DeltaPagePayload<CalendarEvent>) => void,
    failed: () => void,
  ) => () => void;
  /** api.calendar.demo.ensureDemoCalendars */
  ensureDemo: () => Promise<unknown>;
};

/**
 * Keep the store's calendars and events in step with the server: calendars
 * whole, events as delta pages. calendarReady turns true once both have
 * landed (or one failed, so the screen stops waiting and shows the cached
 * schedule); calendarSyncError says the schedule may be behind. The cached
 * rows render the whole time. Returns the unsubscribe.
 */
export function subscribeCalendar(source: CalendarSource): () => void {
  let active = true;
  let calendarsReady = false;
  let eventsReady = false;
  const errors = new Set<string>();
  mailStore.getState().setCalendarState({ calendarReady: false, calendarSyncError: null });
  const publish = () => {
    if (!active) return;
    mailStore.getState().setCalendarState({
      calendarReady: errors.size > 0 || (calendarsReady && eventsReady),
      calendarSyncError: errors.size
        ? "Calendar couldn’t refresh. Your saved schedule is still available."
        : null,
    });
  };
  const failed = (channel: string) => {
    errors.add(channel);
    publish();
  };
  const subscriptions = [
    source.calendars(
      (rows) => {
        if (!active) return;
        mailStore.getState().syncTable("calendars", rows);
        calendarsReady = true;
        errors.delete("calendars");
        publish();
      },
      () => failed("calendars"),
    ),
    subscribeDeltaPages<CalendarEvent>(
      source.events,
      (rows) => {
        if (active) mailStore.getState().syncTable("events", rows);
      },
      () => {
        eventsReady = true;
        errors.delete("events");
        publish();
      },
      () => failed("events"),
    ),
  ];
  void source.ensureDemo().then(
    () => {
      errors.delete("demo");
      publish();
    },
    () => failed("demo"),
  );
  return () => {
    active = false;
    subscriptions.forEach((unsubscribe) => unsubscribe());
  };
}
