// Deep links into the calendar (tersemail://calendar[?day=YYYY-MM-DD],
// tersemail://event/<id>) while the app is running. Left to expo-router they
// open inside whatever modal is up (Settings, a composer) and stack a second
// calendar above the first. Like a tapped meeting push, a link leaves the
// open modals and goes through the same openers the app uses, so an existing
// calendar is reused and a new event's id follows its server row.
// A cold start keeps expo-router's own handling: the stack is just the inbox.
import { router } from "expo-router";
import { mailStore } from "@mail/shared/src/store/mailStore";
import { openCalendarScreen, openEventScreen } from "../lib/openEvent";
import { calendarLink } from "../lib/calendarLink";

export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string | null {
  if (initial || !mailStore.getState().authToken) return path;
  const link = calendarLink(path);
  if (!link) return path;
  try {
    if (router.canDismiss()) router.dismissAll();
    if (link.screen === "calendar") openCalendarScreen(link.day);
    else openEventScreen(link.id, "outside");
    return null;
  } catch (e) {
    console.warn("[link] could not open the calendar link", e);
    return path;
  }
}
