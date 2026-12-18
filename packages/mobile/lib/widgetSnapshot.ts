// What the home and lock screen widgets show, built from the local store.
// The widget extension cannot run JS or reach the network, so the app writes
// this snapshot into the shared App Group whenever the store changes and the
// widgets render from it, offline included. Pure, so it can be tested.
import type { Thread } from "@mail/shared/src/store/types";
import type { CalendarEvent } from "@mail/shared/src/lib/calendarTypes";
import { calendarView, eventCalendar } from "@mail/shared/src/lib/calendarLayout";
import { addCalendarDays, eventJoinUrl, legibleCalendarColor, localDayKey, localDayStart } from "@mail/shared/src/lib/calendar";
import { participantsLine, senderHue } from "@mail/shared/src/lib/format";
import { isOwnAddress } from "@mail/shared/src/lib/sendAs";
import { primaryAccount, visibleThreadsFor } from "./account";
import { dark, light } from "./theme";

export const WIDGET_THREADS = 8;
export const WIDGET_DAYS = 8;
export const WIDGET_EVENTS = 120;

export type WidgetThread = {
  id: string;
  from: string;
  subject: string;
  snippet: string;
  at: number;
  unread: boolean;
  starred: boolean;
  hue: number;
};

export type WidgetEvent = {
  id: string;
  title: string;
  start: number;
  end: number;
  allDay: boolean;
  /** Calendar color made legible on the light and dark widget backgrounds. */
  color: string;
  colorDark: string;
  location?: string;
  join?: string;
  /** "needsAction" | "tentative" when the event still asks for a reply. */
  response?: string;
};

export type WidgetSnapshot = {
  v: 1;
  signedIn: boolean;
  mail: { unread: number; total: number; threads: WidgetThread[] };
  /** Live events on visible calendars from the start of today through the
   *  next WIDGET_DAYS days, declined ones left out, sorted by start. */
  events: WidgetEvent[];
};

function sender(thread: Thread, me: any): string {
  return participantsLine(thread, me) || "(no sender)";
}

function senderEmail(thread: Thread, me: any): string {
  const other = [...thread.participants].reverse().find((p) => !me || !isOwnAddress(me, p.email));
  return (other ?? thread.participants[0])?.email ?? "";
}

/** An all-day event is stored as UTC midnights; the widget reads every
 *  stamp as a local instant, so its days move to local midnights here. */
function localSpan(e: CalendarEvent): { start: number; end: number } {
  if (!e.all_day) return { start: e.start, end: e.end };
  const day = (stamp: number) => localDayStart(new Date(stamp).toISOString().slice(0, 10));
  return { start: day(e.start), end: day(e.end) };
}

function widgetEvent(view: ReturnType<typeof calendarView>, e: CalendarEvent): WidgetEvent {
  const raw = eventCalendar(view, e)?.color;
  const join = eventJoinUrl(e) ?? undefined;
  const asks = e.my_response === "needsAction" || e.my_response === "tentative";
  return {
    id: e._id,
    title: e.summary || "(no title)",
    ...localSpan(e),
    allDay: e.all_day,
    color: raw ? legibleCalendarColor(raw, light.bg, light.ink) : light.accent,
    colorDark: raw ? legibleCalendarColor(raw, dark.bg, dark.ink) : dark.accent,
    ...(e.location?.trim() ? { location: e.location.trim() } : {}),
    ...(join ? { join } : {}),
    ...(asks ? { response: e.my_response } : {}),
  };
}

export function widgetSnapshot(s: any, now = Date.now()): WidgetSnapshot {
  // As the inbox decides: a mailbox in the local store, whatever the
  // keychain has answered yet, so a locked launch still fills the widgets.
  const hasAccount = !!primaryAccount(s);

  const inbox = hasAccount ? visibleThreadsFor({ ...s, accountScope: undefined }, "inbox") : [];
  const meFor = (t: Thread) => s.accounts?.[t.account_id] ?? primaryAccount(s) ?? undefined;
  const threads = inbox.slice(0, WIDGET_THREADS).map((t) => {
    const me = meFor(t);
    return {
      id: t._id,
      from: sender(t, me),
      subject: t.subject || "(no subject)",
      snippet: t.snippet ?? "",
      at: t.last_at,
      unread: t.is_unread,
      starred: t.is_starred,
      hue: senderHue(senderEmail(t, me)),
    };
  });

  const today = localDayKey(now);
  const from = localDayStart(today);
  const to = localDayStart(addCalendarDays(today, WIDGET_DAYS));
  const view = calendarView({
    accounts: s.accounts ?? {},
    calendars: s.calendars ?? {},
    events: s.events ?? {},
    clientState: s.clientState ?? {},
  });
  const events = view.events
    .filter((e) => e.my_response !== "declined")
    .map((e) => widgetEvent(view, e))
    .filter((e) => e.end > from && e.start < to)
    .sort((a, b) => a.start - b.start || Number(b.allDay) - Number(a.allDay) || a.end - b.end)
    .slice(0, WIDGET_EVENTS);

  return {
    v: 1,
    signedIn: hasAccount,
    mail: { unread: inbox.filter((t) => t.is_unread).length, total: inbox.length, threads },
    events,
  };
}
