import { unsavedEvent } from "@mail/shared/src/lib/calendarLayout";
import type { CalendarEvent } from "@mail/shared/src/lib/calendarTypes";
import { mailStore, type EventPatch } from "../../store/mailStore";

/** Saves a change to an event here at once and queues it for the server.
 *  An event Google refused to create has no row there to change, so the
 *  change goes out as that create again. */
export function saveEventPatch(event: CalendarEvent, patch: EventPatch): void {
  if (!Object.keys(patch).length) return;
  const store = mailStore.getState();
  if (unsavedEvent(event)) store.resendLocalEvent(event._id, patch);
  else
    store.updateEvent({
      account_id: event.account_id,
      calendar_google_id: event.calendar_google_id,
      google_id: event.google_id,
      patch,
    });
}
