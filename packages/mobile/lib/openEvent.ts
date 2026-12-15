// Every way into an event goes through here: the inbox's next meeting, a
// tapped meeting push, a deep link. The store learns which event is open
// before the screen asks, so a new event's id can follow its server row.
import { router } from "expo-router";
import { mailStore } from "@mail/shared/src/store/mailStore";

// `outside`: opened from outside the calendar (the inbox's next meeting, a
// push, a link), so the screen offers a way to the event's day.
export function openEventScreen(id: string, from?: "outside"): void {
  mailStore.getState().setCalendarState({ calendarOpenId: id });
  router.push({ pathname: "/event/[id]", params: from ? { id, from } : { id } });
}

/** The calendar on `day` (a YYYY-MM-DD key), or today. */
// navigate, not push: a calendar already on the stack is reused (and moved
// to `day`) instead of a second one stacking above it.
export function openCalendarScreen(day?: string): void {
  router.navigate(day ? { pathname: "/calendar", params: { day } } : "/calendar");
}
