import React, { useEffect, useRef, useState } from "react";
import { router, useLocalSearchParams } from "expo-router";
import { mailStore } from "@mail/shared/src/store/mailStore";
import type { Account } from "@mail/shared/src/store/types";
import type { CalendarEvent } from "@mail/shared/src/lib/calendarTypes";
import { eventCalendar, eventDay, findEvent } from "@mail/shared/src/lib/calendarLayout";
import { localDayStart } from "@mail/shared/src/lib/calendar";
import { useCalendarSync, useCalendarView } from "../../components/calendar/primitives";
import { EventDetail, EventMissing } from "../../components/calendar/EventDetail";
import { routeErrorBoundary } from "../../components/RouteError";

// /event/<id>: one event, from the local store. The id is the row id or the
// client id a new event was created with, so the screen keeps its event when
// the server row replaces the local one. Events on hidden calendars open too.

const dayLabel = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" });

export const ErrorBoundary = routeErrorBoundary("Couldn’t show this event", { fallback: "/calendar" });

export default function EventScreen(): React.ReactElement {
  const { id, from } = useLocalSearchParams<{ id: string; from?: string }>();
  const events = (mailStore as any)((s: any) => s.events) as Record<string, CalendarEvent>;
  const accounts = (mailStore as any)((s: any) => s.accounts) as Record<string, Account>;
  const hydrated = (mailStore as any)((s: any) => s.hydrated) as boolean;
  const view = useCalendarView();
  const { ready } = useCalendarSync();

  const found = findEvent(events, id);
  const live = found && !found.deleted ? found : undefined;
  // Deleting from here pops the screen; keep painting the event while it
  // slides away instead of flashing the "not here" frame.
  const leaving = useRef<CalendarEvent | null>(null);
  const event = live ?? leaving.current ?? undefined;

  // A push can open an event a moment before its row syncs: hold a quiet
  // frame briefly, then say it is not here (offline, it may never come).
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setWaited(true), 4000);
    return () => clearTimeout(timer);
  }, []);

  if (!event) return <EventMissing loading={!hydrated || (!ready && !waited)} />;
  return (
    <EventDetail
      event={event}
      calendar={eventCalendar(view, event)}
      account={accounts[event.account_id]}
      // Opened from the inbox's next meeting, a push or a link: no calendar
      // sits under this screen, so offer the event's day. The calendar takes
      // this screen's place and Back still returns to where you came from.
      showInCalendar={
        from === "outside"
          ? {
              label: dayLabel.format(localDayStart(eventDay(event))),
              onPress: () => router.replace({ pathname: "/calendar", params: { day: eventDay(event), event: event._id } }),
            }
          : undefined
      }
      onLeave={() => {
        leaving.current = event;
      }}
    />
  );
}
