import { useEffect } from "react";
import { useAuthToken } from "@convex-dev/auth/react";
import { api } from "@mail/convex/convex/_generated/api";
import { subscribeCalendar } from "@mail/shared/src/store/calendarSync";
import { useTracked } from "../store/mailStore";
import { convexClient } from "./ConvexSync";

export function CalendarSync(): null {
  const state = useTracked([(s) => s.authToken]);
  const authenticated = useAuthToken() !== null;
  useEffect(() => {
    const token = state.authToken ?? undefined;
    if (!token && !authenticated) return;
    const client = convexClient();
    return subscribeCalendar({
      calendars: (update, failed) =>
        client.onUpdate(api.calendar.read.listCalendars, { token }, update, failed),
      events: (since, update, failed) =>
        client.onUpdate(api.calendar.read.listEvents, { token, since }, update, failed),
      ensureDemo: () =>
        client.mutation(api.calendar.demo.ensureDemoCalendars, { token }),
    });
  }, [state.authToken, authenticated]);
  return null;
}
