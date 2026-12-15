import React, { useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { mailStore } from "@mail/shared/src/store/mailStore";
import type { CalendarEvent } from "@mail/shared/src/lib/calendarTypes";
import type { Account } from "@mail/shared/src/store/types";
import {
  defaultEventTime,
  editableEvent,
  localDateTime,
  localDayKey,
  utcDayStamp,
} from "@mail/shared/src/lib/calendar";
import { eventCalendar, findEvent } from "@mail/shared/src/lib/calendarLayout";
import { fonts } from "../../lib/theme";
import { useTheme } from "../../lib/useTheme";
import { useCalendarView } from "../../components/calendar/primitives";
import { EventForm } from "../../components/calendar/EventForm";
import { routeErrorBoundary } from "../../components/RouteError";

// The event composer route.
//   /event/edit?id=<event _id or client_id>       edit that event
//   /event/edit?day=YYYY-MM-DD[&start=ms][&end=ms][&allDay=1]   a new event
// With no start, a new event takes the day's first free half hour.

const HALF_HOUR = 30 * 60_000;

export const ErrorBoundary = routeErrorBoundary("Couldn’t open this event for editing", { fallback: "/calendar" });

export default function EventEditScreen(): React.ReactElement {
  const params = useLocalSearchParams<{ id?: string; day?: string; start?: string; end?: string; allDay?: string }>();
  const view = useCalendarView();
  const events = (mailStore as any)((s: any) => s.events) as Record<string, CalendarEvent>;
  const accounts = (mailStore as any)((s: any) => s.accounts) as Record<string, Account>;

  // The event as it was when the composer opened. The form edits that copy;
  // the live row can change id (a create landing) without resetting it.
  const live = params.id ? findEvent(events, params.id) : undefined;
  const opened = useRef<CalendarEvent | undefined>(live);
  if (!opened.current && live) opened.current = live;
  const event = opened.current;

  // The new event's slot, fixed once so the form does not move under the
  // person as other events sync in.
  const [slot] = useState(() => {
    const now = Date.now();
    const day = params.day && Number.isFinite(utcDayStamp(params.day)) ? params.day : localDayKey(now);
    const start = Number(params.start);
    if (Number.isFinite(start) && start > 0) {
      const end = Number(params.end);
      return { start, end: Number.isFinite(end) && end > start ? end : start + HALF_HOUR };
    }
    if (params.allDay === "1") {
      const nine = localDateTime(day, "09:00");
      return { start: nine, end: nine + HALF_HOUR };
    }
    return defaultEventTime(day, view.events, now);
  });

  // Where a new event can go: writable calendars, shown ones first, and a
  // shown primary ahead of them. A hidden primary is never the default,
  // since the new event would land somewhere the person is not looking.
  const calendars = useMemo(() => {
    const rows = [...view.writable];
    const primary = rows.findIndex((row) => row.primary && view.visible.includes(row));
    if (primary > 0) rows.unshift(...rows.splice(primary, 1));
    return rows;
  }, [view.writable, view.visible]);
  const accountEmails = useMemo(
    () => Object.fromEntries(Object.values(accounts).map((a) => [a._id, a.email])),
    [accounts],
  );
  const demoAccounts = useMemo(
    () => new Set(Object.values(accounts).filter((a) => a.provider === "demo").map((a) => a._id)),
    [accounts],
  );

  if (params.id) {
    if (!event) return <Notice title="Event not found" body="It may have been deleted, or it has not synced to this phone yet." />;
    const calendar = eventCalendar(view, event);
    if (!calendar || !editableEvent(event, calendar))
      return (
        <Notice
          title="You can’t edit this event"
          body="Only the organizer can change it, on a calendar you can write to."
        />
      );
    return (
      <EventForm
        event={event}
        start={event.start}
        end={event.end}
        calendars={calendars}
        accountEmails={accountEmails}
        demoAccounts={demoAccounts}
      />
    );
  }
  if (calendars.length === 0)
    return (
      <Notice
        title="No calendar to add to"
        body="Connect a Google account with a calendar you can edit, in Settings."
      />
    );
  return (
    <EventForm
      start={slot.start}
      end={slot.end}
      allDay={params.allDay === "1"}
      calendars={calendars}
      accountEmails={accountEmails}
      demoAccounts={demoAccounts}
    />
  );
}

function Notice({ title, body }: { title: string; body: string }): React.ReactElement {
  const { t } = useTheme();
  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: t.bg }]} edges={["top", "bottom"]}>
      <View style={[styles.header, { borderBottomColor: t.rule }]}>
        <Pressable hitSlop={12} onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Close">
          <Ionicons name="chevron-down" size={22} color={t.inkMuted} />
        </Pressable>
      </View>
      <View style={styles.notice}>
        <Ionicons name="calendar-clear-outline" size={28} color={t.inkFaint} />
        <Text style={[styles.noticeTitle, { color: t.ink }]}>{title}</Text>
        <Text style={[styles.noticeBody, { color: t.inkMuted }]}>{body}</Text>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  notice: { flex: 1, alignItems: "center", justifyContent: "center", gap: 8, padding: 32 },
  noticeTitle: { fontFamily: fonts.readSemiBold, fontSize: 20, textAlign: "center" },
  noticeBody: { fontFamily: fonts.ui, fontSize: 14, lineHeight: 20, textAlign: "center" },
});
