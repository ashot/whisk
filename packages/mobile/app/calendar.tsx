import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import Reanimated, { FadeInDown, FadeOutDown } from "react-native-reanimated";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { mailStore } from "@mail/shared/src/store/mailStore";
import { calendarMobileView } from "@mail/shared/src/store/selectors";
import { platformEnv } from "@mail/shared/src/env";
import type { Account } from "@mail/shared/src/store/types";
import {
  CALENDAR_SYNC_FUTURE_DAYS,
  CALENDAR_SYNC_PAST_DAYS,
  addCalendarDays,
  bookedMinutes,
  eventDuration,
  localDayKey,
  localDayStart,
} from "@mail/shared/src/lib/calendar";
import {
  dayRange,
  eventCalendar,
  eventDay,
  eventsByDay,
  findEvent,
  minuteOfDay,
  sharedCalendarNames,
} from "@mail/shared/src/lib/calendarLayout";
import { calendarTrouble } from "@mail/shared/src/lib/calendarTrouble";
import type { CalendarEvent } from "@mail/shared/src/lib/calendarTypes";
import { connectGmail, refreshSync } from "../lib/auth";
import { openEventScreen } from "../lib/openEvent";
import { fonts } from "../lib/theme";
import { useTheme } from "../lib/useTheme";
import { AgendaList, DayBlock } from "../components/calendar/AgendaList";
import { CalendarFilter } from "../components/calendar/CalendarFilter";
import { DayTimeline } from "../components/calendar/DayTimeline";
import { takeCalendarLanding } from "../components/calendar/EventFormLanding";
import { MonthGrid } from "../components/calendar/MonthGrid";
import { SwipePager } from "../components/calendar/SwipePager";
import { WeekStrip } from "../components/calendar/WeekStrip";
import { WEEK_START, addMonths } from "../components/calendar/pickers/timeParts";
import { routeErrorBoundary } from "../components/RouteError";
import { useToastInset } from "../components/Toasts";
import {
  calendarColor,
  useCalendarSync,
  useCalendarView,
  useNow,
} from "../components/calendar/primitives";

// The calendar on the phone. Three ways to read the same local schedule:
// a list from two weeks back to the end of the synced window, one day as a
// timeline, and a month grid over the chosen day's events. The way chosen
// is a synced preference; the chosen day is where you are. Everything here
// renders from the store, so the cached schedule shows offline at launch.

type Mode = "list" | "day" | "month";
const MODES: Array<{ id: Mode; label: string }> = [
  { id: "list", label: "List" },
  { id: "day", label: "Day" },
  { id: "month", label: "Month" },
];
// The synced window, the same days the server keeps: the first day holds
// events from the window's start on, and the last day before the window's
// end is the last whole one. The partial day past it may hold a few synced
// rows, but it can't be opened, so it shows no dots either.
const PAST_DAYS = CALENDAR_SYNC_PAST_DAYS;
const FUTURE_DAYS = CALENDAR_SYNC_FUTURE_DAYS - 1;
// A pull to refresh stops when the sync lands, or after this at most.
const REFRESH_CAP_MS = 4000;
// The trouble banner: its height and its gap above the home indicator.
const ISSUE_HEIGHT = 44;
const ISSUE_GAP = 12;
// How long a linked event stays marked: long enough for its flash.
const FLASH_MS = 1500;

const monthOnly = new Intl.DateTimeFormat(undefined, { month: "long" });
const monthYear = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" });
const longDay = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" });

function monthTitle(day: string, today: string): string {
  const date = localDayStart(day);
  return day.slice(0, 4) === today.slice(0, 4) ? monthOnly.format(date) : monthYear.format(date);
}

export const ErrorBoundary = routeErrorBoundary("Couldn’t show your calendar");

export default function CalendarScreen(): React.ReactElement {
  const { t, mode: theme } = useTheme();
  const params = useLocalSearchParams<{ day?: string; event?: string }>();
  const view = useCalendarView();
  const sync = useCalendarSync();
  const accountMap = (mailStore as any)((s: any) => s.accounts) as Record<string, Account>;
  const eventMap = (mailStore as any)((s: any) => s.events) as Record<string, CalendarEvent> | undefined;
  const insets = useSafeAreaInsets();
  const mode: Mode = (mailStore as any)(calendarMobileView);
  const now = useNow();
  const today = localDayKey(now);
  const min = addCalendarDays(today, -PAST_DAYS);
  const max = addCalendarDays(today, FUTURE_DAYS);
  const clamp = (day: string) => (day < min ? min : day > max ? max : day);

  const initial = /^\d{4}-\d{2}-\d{2}$/.test(params.day ?? "") ? clamp(params.day!) : today;
  const [selected, setSelected] = useState(initial);
  // A day picked by a control (not by scrolling the list) moves the list.
  const [target, setTarget] = useState({ day: initial, nonce: 0 });
  const [filterOpen, setFilterOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const go = useCallback((day: string) => {
    setSelected(day);
    setTarget((prev) => ({ day, nonce: prev.nonce + 1 }));
  }, []);

  // Back from the composer: show the day the saved event is on, and in the
  // day view scroll to its time. Shown once: the timeline drops it after
  // scrolling there, and changing views drops it too.
  const [landing, setLanding] = useState<{ minute: number; nonce: number } | null>(null);
  const clearLanding = useCallback(() => setLanding(null), []);

  // A link to one event ("Show in calendar"): its day, its row scrolled into
  // view and flashed once, and in the day view its time.
  const [flash, setFlash] = useState<{ id: string; day: string; nonce: number } | null>(null);
  const point = (id: string | undefined, day: string) => {
    const event = id ? findEvent(eventMap ?? {}, id) : undefined;
    if (!event || event.deleted) return;
    setFlash((prev) => ({ id: event._id, day, nonce: (prev?.nonce ?? 0) + 1 }));
    if (!event.all_day && eventDay(event) === day)
      setLanding((prev) => ({ minute: minuteOfDay(event.start, day), nonce: (prev?.nonce ?? 0) + 1 }));
  };
  useEffect(() => {
    point(params.event, initial);
  }, []);
  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(null), FLASH_MS);
    return () => clearTimeout(timer);
  }, [flash?.nonce]);

  // A deep link to a day while the screen is open.
  const linked = useRef(params.day);
  useEffect(() => {
    if (params.day === linked.current) return;
    linked.current = params.day;
    if (params.day && /^\d{4}-\d{2}-\d{2}$/.test(params.day)) {
      go(clamp(params.day));
      point(params.event, clamp(params.day));
    }
  }, [params.day]);
  useFocusEffect(
    useCallback(() => {
      const next = takeCalendarLanding();
      if (!next) return;
      go(clamp(next.day));
      if (next.minute !== null) setLanding((prev) => ({ minute: next.minute!, nonce: (prev?.nonce ?? 0) + 1 }));
    }, [go, min, max]),
  );

  // Midnight passes: someone looking at today keeps looking at today.
  const lastToday = useRef(today);
  useEffect(() => {
    if (lastToday.current !== today && selected === lastToday.current) go(today);
    lastToday.current = today;
  }, [today]);

  const accounts = useMemo(
    () => Object.values(accountMap ?? {}).sort((a, b) => a.email.localeCompare(b.email)),
    [accountMap],
  );
  // Keyed on the ids and addresses alone: a Gmail sync restamps the account
  // rows, and a new `emails` object would re-render every event row.
  const emailsKey = JSON.stringify(accounts.map((a) => [a._id, a.email]));
  const emails = useMemo(
    () => Object.fromEntries(JSON.parse(emailsKey) as [string, string][]) as Record<string, string>,
    [emailsKey],
  );
  const sharedNames = useMemo(() => sharedCalendarNames(view.visible), [view.visible]);
  // The window's events by day, bucketed once per change for every view:
  // the list, the day's busy time, the month's day, and the strip and grid
  // dots. Only days that can be opened are bucketed, so a disabled day past
  // either edge never shows a dot.
  const byDay = useMemo(() => eventsByDay(view.events, dayRange(min, max)), [view.events, min, max]);
  // The calendar colors on each day, for the strip and the grid.
  const dots = useMemo(() => {
    const out: Record<string, string[]> = {};
    for (const day in byDay) {
      const colors: string[] = [];
      for (const event of byDay[day]) {
        if (event.my_response === "declined") continue;
        const color = calendarColor(eventCalendar(view, event), t);
        if (!colors.includes(color)) colors.push(color);
      }
      out[day] = colors;
    }
    return out;
  }, [byDay, view.byKey, t]);

  const canCreate = view.writable.length > 0;
  const hidden = view.calendars.length - view.visible.length;
  const unconnected = accounts.filter((a) => a.provider !== "demo" && !a.calendar_enabled);
  // Every event, hidden calendars too: a refused change is worth reviewing
  // wherever it lives.
  const allEvents = useMemo(() => Object.values(eventMap ?? {}), [eventMap]);
  const trouble = useMemo(
    () => calendarTrouble(accounts, allEvents, sync.error),
    [accounts, allEvents, sync.error],
  );

  const setMode = (next: Mode, day = selected) => {
    if (next === mode) return;
    void Haptics.selectionAsync();
    mailStore.getState().setCalendarMobileView(next);
    setTarget((prev) => ({ day, nonce: prev.nonce + 1 }));
    setLanding(null);
  };

  // The spinner shows real progress: it stops when the server has taken the
  // refresh and new calendar rows land (or the first sync finishes), when
  // the refresh is taken with nothing new to bring, or at the cap. Offline
  // there is nothing to wait for, so it stops at once; the cached schedule
  // is already on screen.
  const onRefresh = useCallback(async () => {
    const st = mailStore.getState() as any;
    // Read at call time, so the callback keeps one identity across renders.
    for (const account of Object.values(st.accounts ?? {}) as Account[])
      if (account.calendar_enabled && account.calendar_write_error)
        st.retryCalendarWrites({ account_id: account._id });
    if (!platformEnv().isOnline()) return;
    setRefreshing(true);
    await new Promise<void>((resolve) => {
      let done = false;
      const timers: ReturnType<typeof setTimeout>[] = [];
      const finish = () => {
        if (done) return;
        done = true;
        unsubscribe();
        timers.forEach(clearTimeout);
        resolve();
      };
      const unsubscribe = mailStore.subscribe((next: any, prev: any) => {
        if (next.events !== prev.events || (next.calendarReady && !prev.calendarReady)) finish();
      });
      timers.push(setTimeout(finish, REFRESH_CAP_MS));
      void refreshSync().then(() => timers.push(setTimeout(finish, 1200)));
    });
    setRefreshing(false);
  }, []);

  const create = (day: string) => {
    if (!canCreate) return;
    router.push(`/event/edit?day=${day}`);
  };

  const openDay = (day: string) => {
    go(day);
    setMode("day", day);
  };

  const monthChange = (delta: 1 | -1) => {
    const month = addMonths(selected.slice(0, 7), delta);
    go(clamp(today.startsWith(month) ? today : `${month}-01`));
  };

  // Room under the content for the trouble banner, so the last row and the
  // late hours can scroll clear of it; toasts rise above it too.
  const bottomInset = trouble ? insets.bottom + ISSUE_GAP + ISSUE_HEIGHT + 12 : 0;
  useToastInset(trouble ? insets.bottom + ISSUE_GAP + ISSUE_HEIGHT + 8 : insets.bottom + 16);

  const title = monthTitle(selected, today);
  const loading = !sync.ready && !view.calendars.length;

  let body: React.ReactNode;
  if (loading) body = <Skeleton />;
  else if (!view.calendars.length)
    body = (
      <Empty
        title="No calendars yet"
        line={unconnected.length ? "Connect a Google calendar to see your events here." : "Calendars appear here as they sync."}
        action={
          unconnected.length
            ? { label: "Connect calendar", onPress: () => void connectGmail(unconnected[0].email) }
            : undefined
        }
      />
    );
  else if (!view.visible.length)
    body = (
      <Empty
        title="Every calendar is hidden"
        line="Pick the calendars to show."
        action={{ label: "Show calendars", onPress: () => setFilterOpen(true) }}
      />
    );
  else if (mode === "list")
    body = (
      <>
        <WeekStrip
          selected={selected}
          today={today}
          min={min}
          max={max}
          weekStartsOn={WEEK_START}
          dots={dots}
          onSelect={go}
        />
        <View style={[styles.rule, { backgroundColor: t.rule }]} />
        <AgendaList
          view={view}
          today={today}
          now={now}
          min={min}
          max={max}
          target={target}
          canCreate={canCreate}
          refreshing={refreshing}
          onRefresh={onRefresh}
          onVisibleDay={setSelected}
          onOpenDay={openDay}
          onCreate={create}
          sharedNames={sharedNames}
          emails={emails}
          byDay={byDay}
          flash={flash}
          bottomInset={bottomInset}
        />
      </>
    );
  else if (mode === "day") {
    const booked = bookedMinutes(byDay[selected] ?? [], selected);
    body = (
      <>
        <WeekStrip
          selected={selected}
          today={today}
          min={min}
          max={max}
          weekStartsOn={WEEK_START}
          dots={dots}
          onSelect={go}
        />
        <View style={[styles.dayTitle, { borderBottomColor: t.rule }]}>
          <Text
            style={[styles.dayTitleText, { color: selected === today ? t.accent : t.ink }]}
            accessibilityRole="header"
          >
            {selected === today ? `Today · ${longDay.format(localDayStart(selected))}` : longDay.format(localDayStart(selected))}
          </Text>
          {booked > 0 ? (
            <Text style={[styles.busy, { color: t.inkFaint }]}>
              {eventDuration({ start: 0, end: booked * 60_000 })} busy
            </Text>
          ) : null}
        </View>
        <SwipePager
          pageKey={selected}
          canPrev={selected > min}
          canNext={selected < max}
          onPrev={() => go(addCalendarDays(selected, -1))}
          onNext={() => go(addCalendarDays(selected, 1))}
          style={styles.fill}
        >
          <DayTimeline
            view={view}
            day={selected}
            today={today}
            now={now}
            canCreate={canCreate}
            refreshing={refreshing}
            onRefresh={onRefresh}
            focus={landing}
            onFocused={clearLanding}
            flashId={flash?.day === selected ? flash.id : null}
            bottomInset={bottomInset}
          />
        </SwipePager>
      </>
    );
  } else {
    const events = byDay[selected] ?? eventsByDay(view.events, [selected])[selected] ?? [];
    body = (
      <ScrollView
        style={styles.fill}
        contentContainerStyle={{ paddingBottom: Math.max(40, bottomInset) }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={t.inkFaint} />}
      >
        <MonthGrid
          month={selected.slice(0, 7)}
          selected={selected}
          today={today}
          min={min}
          max={max}
          weekStartsOn={WEEK_START}
          dots={dots}
          onSelect={go}
          onMonth={monthChange}
        />
        <View style={[styles.rule, { backgroundColor: t.rule, marginTop: 6 }]} />
        <DayBlock
          day={selected}
          events={events}
          view={view}
          today={today}
          now={now}
          canCreate={canCreate}
          onOpenDay={openDay}
          onCreate={create}
          sharedNames={sharedNames}
          emails={emails}
          flashId={flash?.day === selected ? flash.id : null}
        />
      </ScrollView>
    );
  }

  return (
    <SafeAreaView style={[styles.fill, { backgroundColor: t.bg }]} edges={["top"]}>
      <View style={styles.header}>
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel="Back"
        >
          <Ionicons name="chevron-back" size={23} color={t.inkMuted} />
        </Pressable>
        <Text style={[styles.title, { color: t.ink }]} numberOfLines={1} accessibilityRole="header">
          {title}
        </Text>
        <Pressable
          onPress={() => {
            void Haptics.selectionAsync();
            go(today);
          }}
          accessibilityRole="button"
          accessibilityLabel="Today"
          accessibilityState={{ selected: selected === today }}
          hitSlop={6}
          style={({ pressed }) => [
            styles.today,
            {
              borderColor: selected === today ? t.rule : t.ruleStrong,
              transform: [{ scale: pressed ? 0.96 : 1 }],
            },
          ]}
        >
          <Text style={[styles.todayText, { color: selected === today ? t.inkFaint : t.ink }]}>Today</Text>
        </Pressable>
        {canCreate && !loading ? (
          <Pressable
            onPress={() => {
              void Haptics.selectionAsync();
              create(selected);
            }}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="New event"
            style={({ pressed }) => [
              styles.add,
              { backgroundColor: t.accent, transform: [{ scale: pressed ? 0.92 : 1 }] },
            ]}
          >
            <Ionicons name="add" size={21} color={t.accentInk} />
          </Pressable>
        ) : null}
        <Pressable
          onPress={() => setFilterOpen(true)}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel={hidden ? `Calendars, ${hidden} hidden` : "Calendars"}
        >
          <Ionicons name="layers-outline" size={22} color={t.inkMuted} />
          {hidden > 0 ? <View style={[styles.badge, { backgroundColor: t.accent, borderColor: t.bg }]} /> : null}
        </Pressable>
      </View>

      <View style={[styles.segment, { backgroundColor: t.bgSunken }]} accessibilityRole="tablist">
        {MODES.map((m) => {
          const active = m.id === mode;
          return (
            <Pressable
              key={m.id}
              onPress={() => setMode(m.id)}
              accessibilityRole="tab"
              accessibilityLabel={`${m.label} view`}
              accessibilityState={{ selected: active }}
              style={[
                styles.segmentItem,
                active && { backgroundColor: theme === "dark" ? t.ruleStrong : t.bgRaised, shadowColor: t.ink },
                active && styles.segmentActive,
              ]}
            >
              <Text
                style={[
                  styles.segmentText,
                  { color: active ? t.ink : t.inkMuted, fontFamily: active ? fonts.uiSemiBold : fonts.uiMedium },
                ]}
              >
                {m.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <View style={styles.fill}>{body}</View>

      {/* Trouble floats over the bottom of the calendar, so its coming and
          going (a retry clears it, a refusal brings it back) never moves the
          timeline or the list under a finger. */}
      {trouble ? (
        <Reanimated.View
          entering={FadeInDown.duration(180)}
          exiting={FadeOutDown.duration(140)}
          style={[styles.issueWrap, { bottom: insets.bottom + ISSUE_GAP }]}
          pointerEvents="box-none"
        >
          <Pressable
            onPress={() => {
              if (trouble.kind === "write" && trouble.eventId) openEventScreen(trouble.eventId);
              else void onRefresh();
            }}
            accessibilityRole="button"
            accessibilityLabel={`${trouble.text}. ${
              trouble.kind === "write" && trouble.eventId ? "Review" : "Retry"
            }`}
            style={({ pressed }) => [
              styles.issue,
              {
                backgroundColor: t.bgRaised,
                borderColor: t.rule,
                shadowColor: t.ink,
                transform: [{ scale: pressed ? 0.98 : 1 }],
              },
            ]}
          >
            <View style={[styles.issueDot, { backgroundColor: t.danger }]} />
            <Text numberOfLines={1} style={[styles.issueText, { color: t.inkMuted }]}>
              {trouble.text}
            </Text>
            <Text style={[styles.issueRetry, { color: t.accent }]}>
              {trouble.kind === "write" && trouble.eventId ? "Review" : refreshing ? "Retrying…" : "Retry"}
            </Text>
          </Pressable>
        </Reanimated.View>
      ) : null}

      <CalendarFilter open={filterOpen} onClose={() => setFilterOpen(false)} view={view} accounts={accounts} />
    </SafeAreaView>
  );
}

function Skeleton(): React.ReactElement {
  const { t } = useTheme();
  return (
    <View style={styles.skeleton} accessibilityLabel="Loading calendar">
      {[0, 1, 2, 3].map((i) => (
        <View key={i} style={styles.skeletonRow}>
          <View style={[styles.skeletonTime, { backgroundColor: t.bgSunken }]} />
          <View style={[styles.skeletonBar, { backgroundColor: t.rule }]} />
          <View style={{ flex: 1, gap: 6 }}>
            <View style={[styles.skeletonLine, { backgroundColor: t.bgSunken, width: `${70 - i * 9}%` }]} />
            <View style={[styles.skeletonLine, { backgroundColor: t.bgSunken, width: "40%", height: 8 }]} />
          </View>
        </View>
      ))}
    </View>
  );
}

function Empty({
  title,
  line,
  action,
}: {
  title: string;
  line: string;
  action?: { label: string; onPress: () => void };
}): React.ReactElement {
  const { t } = useTheme();
  return (
    <View style={styles.empty}>
      <Ionicons name="calendar-clear-outline" size={30} color={t.inkFaint} />
      <Text style={[styles.emptyTitle, { color: t.ink }]}>{title}</Text>
      <Text style={[styles.emptyLine, { color: t.inkFaint }]}>{line}</Text>
      {action ? (
        <Pressable
          onPress={action.onPress}
          accessibilityRole="button"
          accessibilityLabel={action.label}
          style={({ pressed }) => [
            styles.emptyButton,
            { backgroundColor: t.accent, transform: [{ scale: pressed ? 0.96 : 1 }] },
          ]}
        >
          <Text style={[styles.emptyButtonText, { color: t.accentInk }]}>{action.label}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingLeft: 12,
    paddingRight: 18,
    paddingTop: 6,
    paddingBottom: 8,
  },
  title: { flex: 1, fontFamily: fonts.uiSemiBold, fontSize: 24, letterSpacing: 0.1 },
  today: { paddingHorizontal: 12, height: 30, borderRadius: 15, borderWidth: 1, justifyContent: "center" },
  todayText: { fontFamily: fonts.uiSemiBold, fontSize: 13 },
  badge: { position: "absolute", top: -2, right: -3, width: 9, height: 9, borderRadius: 4.5, borderWidth: 1.5 },
  segment: {
    flexDirection: "row",
    marginHorizontal: 16,
    marginBottom: 6,
    padding: 2,
    borderRadius: 9,
  },
  segmentItem: { flex: 1, height: 30, borderRadius: 7, alignItems: "center", justifyContent: "center" },
  segmentActive: { shadowOpacity: 0.08, shadowRadius: 3, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  segmentText: { fontSize: 13 },
  issueWrap: { position: "absolute", left: 14, right: 14 },
  issue: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    minHeight: ISSUE_HEIGHT,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    shadowOpacity: 0.12,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 3,
  },
  issueDot: { width: 6, height: 6, borderRadius: 3 },
  issueText: { flex: 1, fontFamily: fonts.ui, fontSize: 12.5 },
  issueRetry: { fontFamily: fonts.uiSemiBold, fontSize: 12.5 },
  rule: { height: StyleSheet.hairlineWidth },
  dayTitle: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingTop: 2,
    paddingBottom: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  dayTitleText: { fontFamily: fonts.uiSemiBold, fontSize: 15 },
  busy: { fontFamily: fonts.mono, fontSize: 10.5 },
  add: { width: 30, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center" },
  skeleton: { paddingTop: 18, gap: 18 },
  skeletonRow: { flexDirection: "row", gap: 10, paddingHorizontal: 16, alignItems: "stretch" },
  skeletonTime: { width: 54, height: 12, borderRadius: 4 },
  skeletonBar: { width: 4, borderRadius: 2, height: 34 },
  skeletonLine: { height: 12, borderRadius: 4 },
  empty: { flex: 1, alignItems: "center", justifyContent: "center", gap: 8, paddingHorizontal: 40, paddingBottom: 90 },
  emptyTitle: { fontFamily: fonts.uiSemiBold, fontSize: 17 },
  emptyLine: { fontFamily: fonts.ui, fontSize: 13.5, textAlign: "center" },
  emptyButton: { marginTop: 8, paddingHorizontal: 18, height: 38, borderRadius: 19, justifyContent: "center" },
  emptyButtonText: { fontFamily: fonts.uiSemiBold, fontSize: 14 },
});
