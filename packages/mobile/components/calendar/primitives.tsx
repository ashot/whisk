import React, { useEffect, useState } from "react";
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import Reanimated, { useAnimatedStyle, useSharedValue, withDelay, withSequence, withTiming } from "react-native-reanimated";
import { mailStore } from "@mail/shared/src/store/mailStore";
import type { Calendar, CalendarEvent } from "@mail/shared/src/lib/calendarTypes";
import { addCalendarDays, legibleCalendarColor, localDayKey, localDayStart } from "@mail/shared/src/lib/calendar";
import {
  calendarAccounts,
  calendarAccountsKey,
  calendarView,
  type CalendarView,
  type EventWriteState,
} from "@mail/shared/src/lib/calendarLayout";
import { fonts, type Theme } from "../../lib/theme";
import { useTheme } from "../../lib/useTheme";

// The pieces every calendar screen shares, so the agenda, day, month, detail
// and composer read as one surface. Colors come from the theme; a calendar's
// own color (Google's) marks only its events.

// ————— data hooks —————

const pick = <T,>(selector: (s: any) => T): T => (mailStore as any)(selector) as T;

// One calendar view for the whole app, rebuilt only when one of its four
// inputs changes identity. Every mounted screen (the inbox's next meeting
// bar, the calendar, an event and the composer) shares the same result, so
// an events change costs one filter and sort pass, not one per screen.
let viewInputs: readonly unknown[] = [];
let viewMemo: CalendarView | null = null;
function sharedCalendarView(
  accounts: any,
  calendars: any,
  events: any,
  calendar: unknown,
  calendarHidden: unknown,
  calendarMeetings: unknown,
): CalendarView {
  const inputs = [accounts, calendars, events, calendar, calendarHidden, calendarMeetings];
  if (!viewMemo || inputs.some((input, i) => input !== viewInputs[i])) {
    viewMemo = calendarView({ accounts, calendars, events, clientState: { calendar, calendarHidden, calendarMeetings } });
    viewInputs = inputs;
  }
  return viewMemo;
}

/** The calendar as every screen sees it (shared calendarView): connected,
 *  visible and writable calendars and the visible events sorted by start.
 *  Renders from the local store; never waits on the network. */
export function useCalendarView(): CalendarView {
  // Only what the view reads of each account: a Gmail sync restamping the
  // account docs must not rebuild the view.
  const accounts = calendarAccounts(pick((s) => calendarAccountsKey(s.accounts)));
  const calendars = pick((s) => s.calendars);
  const events = pick((s) => s.events);
  // Only the calendar prefs (calendarPrefsOf): a mail preference toggled
  // elsewhere must not rebuild the view (and every memo keyed on it).
  const calendar = pick((s) => s.clientState?.calendar);
  const hidden = pick((s) => s.clientState?.calendarHidden ?? s.clientState?.prefs?.calendarHidden);
  const meetings = pick((s) => s.clientState?.calendarMeetings ?? s.clientState?.prefs?.calendarMeetings);
  return sharedCalendarView(accounts, calendars, events, calendar, hidden, meetings);
}

/** Whether the first calendar sync since launch has landed, and the sync
 *  trouble line if it could not refresh. Cached rows show either way. */
export function useCalendarSync(): { ready: boolean; error: string | null } {
  const ready = pick((s) => s.calendarReady) as boolean;
  const error = pick((s) => s.calendarSyncError) as string | null;
  return { ready, error };
}

// The event ids with an outbox write on the way, built once per change of
// the outbox (keys are "events:<id>" or "events:<id>:<field>"), so each row
// looks itself up instead of scanning every pending key, mail included.
let pendingInput: unknown = null;
let pendingIds = new Set<string>();
function pendingEventIds(pending: Record<string, unknown> | undefined): Set<string> {
  if (pending === pendingInput) return pendingIds;
  const ids = new Set<string>();
  for (const key in pending ?? {}) {
    if (!key.startsWith("events:")) continue;
    const rest = key.slice(7);
    ids.add(rest);
    // An id may itself hold a colon: every prefix before one could be it.
    for (let i = rest.indexOf(":"); i > 0; i = rest.indexOf(":", i + 1)) ids.add(rest.slice(0, i));
  }
  pendingInput = pending;
  pendingIds = ids;
  return ids;
}

/** An event's write state (pending / error / null), live, the same rule as
 *  the shared eventWriteState. Selects the derived string, so an outbox
 *  change for anything else (a mail archive, another event) does not
 *  re-render the row. */
export function useEventWriteState(event: CalendarEvent | undefined): EventWriteState {
  return pick((s) => {
    if (!event) return null;
    if (event.write_error) return "error";
    if (event.pending_outbound) return "pending";
    return pendingEventIds(s.pending).has(event._id) ? "pending" : null;
  });
}

/** The current time, refreshed every `everyMs` (default 30 s), for the now
 *  line, "In 5m" labels and the next meeting. */
export function useNow(everyMs = 30_000): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}

// ————— color —————

/** A calendar's color, or the accent when Google gave none, fit to read on
 *  this theme's page: a pale pastel that would vanish as a dot, border or
 *  bar on the cream page is mixed toward ink until it reaches 3:1. */
// The contrast mix loops, and every row, block and month dot asks for it on
// each events change; the answer depends only on the color and the theme.
const legibleColors = new Map<string, string>();

export function calendarColor(calendar: Pick<Calendar, "color"> | undefined, t: Theme): string {
  if (!calendar?.color) return t.accent;
  const key = `${calendar.color}|${t.bg}|${t.ink}`;
  let color = legibleColors.get(key);
  if (color === undefined) {
    color = legibleCalendarColor(calendar.color, t.bg, t.ink);
    legibleColors.set(key, color);
  }
  return color;
}

/** A translucent fill of a calendar color for event blocks (hex colors from
 *  Google; anything else falls back to the theme's soft accent). */
export function calendarTint(color: string, t: Theme, alpha = 0.16): string {
  const hex = /^#([0-9a-f]{6})$/i.exec(color)?.[1];
  if (!hex) return t.accentSoft;
  const n = parseInt(hex, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/** A wash of the calendar's color that brightens and fades once (about
 *  600ms, after the screen settles), laid over an event so the eye finds
 *  the one a link pointed at. Its parent must clip or be the event's box. */
export function FlashOverlay({ color }: { color: string }): React.ReactElement {
  const { t } = useTheme();
  const opacity = useSharedValue(0);
  useEffect(() => {
    opacity.value = withDelay(300, withSequence(withTiming(1, { duration: 150 }), withTiming(0, { duration: 450 })));
  }, []);
  const style = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return (
    <Reanimated.View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, { backgroundColor: calendarTint(color, t, 0.35) }, style]}
    />
  );
}

/** Ink that reads on a calendar color: dark on Google's pale pastels,
 *  white on the deep ones. */
export function inkOn(color: string): string {
  const hex = /^#([0-9a-f]{6})$/i.exec(color)?.[1];
  if (!hex) return "#fff";
  const n = parseInt(hex, 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return 0.299 * r + 0.587 * g + 0.114 * b > 165 ? "#201c17" : "#fff";
}

/** The small calendar color dot. Hollow for an invitation not answered yet
 *  or answered maybe. */
export function CalendarDot({
  color,
  size = 8,
  hollow = false,
  style,
}: {
  color: string;
  size?: number;
  hollow?: boolean;
  style?: StyleProp<ViewStyle>;
}): React.ReactElement {
  return (
    <View
      style={[
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: hollow ? "transparent" : color,
          borderWidth: hollow ? 1.5 : 0,
          borderColor: color,
        },
        style,
      ]}
    />
  );
}

/** Whether an event is an invitation the person has not said yes to. */
export function isTentative(event: CalendarEvent): boolean {
  return event.my_response === "needsAction" || event.my_response === "tentative";
}

// ————— time labels —————

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const weekdayFormat = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" });
const longDayFormat = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" });
const hourFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric" });
const monthFormat = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" });

/** "9:30 AM" in the device's locale. */
export function formatTime(stamp: number): string {
  return timeFormat.format(stamp);
}

/** "9:30 – 10:00 AM" for a timed event on `day`, clipped to that day, or
 *  "All day". */
export function formatTimeRange(event: Pick<CalendarEvent, "start" | "end" | "all_day">, day?: string): string {
  if (event.all_day) return "All day";
  const start = day ? Math.max(event.start, localDayStart(day)) : event.start;
  const end = day ? Math.min(event.end, localDayStart(addCalendarDays(day, 1))) : event.end;
  const range = (timeFormat as any).formatRange?.(start, end) as string | undefined;
  return range ?? `${timeFormat.format(start)} – ${timeFormat.format(end)}`;
}

/** "Today", "Tomorrow", "Yesterday", else "Wed, Mar 11" (or the long form). */
export function formatDayTitle(day: string, long = false, today = localDayKey()): string {
  if (day === today) return "Today";
  if (day === addCalendarDays(today, 1)) return "Tomorrow";
  if (day === addCalendarDays(today, -1)) return "Yesterday";
  return (long ? longDayFormat : weekdayFormat).format(localDayStart(day));
}

/** "March 2026" for "2026-03" or any day key in it. */
export function formatMonthTitle(dayOrMonth: string): string {
  return monthFormat.format(localDayStart(`${dayOrMonth.slice(0, 7)}-01`));
}

/** The hour label on a timeline's left edge: "9 AM", or "09" on a 24 hour
 *  locale. */
export function formatHour(hour: number): string {
  return hourFormat.format(new Date(2000, 0, 1, hour)).replace(/\s+/g, " ").trim();
}

// ————— text pieces —————

/** The small uppercase mono label over a group (a day, "Calendars",
 *  "Guests"), styled like Settings' section labels. */
export function SectionHeader({
  title,
  detail,
  accent = false,
  style,
}: {
  title: string;
  /** A muted right-hand note, e.g. "3 events". */
  detail?: string;
  /** Paint the title in the accent (today). */
  accent?: boolean;
  style?: StyleProp<ViewStyle>;
}): React.ReactElement {
  const { t } = useTheme();
  return (
    <View style={[styles.header, style]}>
      <Text style={[styles.headerTitle, { color: accent ? t.accent : t.inkMuted }]} numberOfLines={1}>
        {title.toUpperCase()}
      </Text>
      {detail ? (
        <Text style={[styles.headerDetail, { color: t.inkFaint }]} numberOfLines={1}>
          {detail}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: 8,
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 4,
  },
  headerTitle: { fontFamily: fonts.mono, fontSize: 10.5, letterSpacing: 1.4, flexShrink: 1 },
  headerDetail: { fontFamily: fonts.mono, fontSize: 10.5 },
});
