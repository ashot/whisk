import React, { useCallback, useEffect, useMemo, useRef } from "react";
import {
  FlatList,
  RefreshControl,
  StyleSheet,
  Text,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import type { CalendarEvent } from "@mail/shared/src/lib/calendarTypes";
import { bookedMinutes, eventDuration, localDayStart } from "@mail/shared/src/lib/calendar";
import { eventCalendar, type CalendarView } from "@mail/shared/src/lib/calendarLayout";
import { agendaBlocks, blockDays, dayAtTop, type AgendaBlock as Block } from "./agenda";
import { fonts } from "../../lib/theme";
import { useTheme } from "../../lib/useTheme";
import { EventRow } from "./EventRow";
import { ScrollGuard, TapPressable } from "./TapPressable";
import { formatTime } from "./primitives";

// The schedule as a list, from two weeks back to the end of the synced
// window. Each day with events gets its own heading; a run of empty days in
// a month folds into one quiet line; a month change gets a heading of its
// own. Today shows a now line between what is over and what is next. The
// day at the top of the list is reported back so the week strip follows the
// scroll, and a day picked elsewhere scrolls the list to it.

const weekdayLong = new Intl.DateTimeFormat(undefined, { weekday: "long" });
const weekdayShort = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric" });
const monthName = new Intl.DateTimeFormat(undefined, { month: "long" });
const monthYear = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" });
const fullDate = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" });

export function AgendaList({
  view,
  today,
  now,
  min,
  max,
  target,
  canCreate,
  refreshing,
  onRefresh,
  onVisibleDay,
  onOpenDay,
  onCreate,
  sharedNames,
  emails,
  byDay,
  flash,
  bottomInset = 0,
}: {
  view: CalendarView;
  /** The screen's events by day over min…max, so the list does not bucket
   *  them a second time. */
  byDay?: Record<string, CalendarEvent[]>;
  today: string;
  now: number;
  min: string;
  max: string;
  /** A day picked elsewhere; the list scrolls to it when `nonce` changes. */
  target: { day: string; nonce: number };
  canCreate: boolean;
  refreshing: boolean;
  onRefresh: () => void;
  onVisibleDay: (day: string) => void;
  onOpenDay: (day: string) => void;
  onCreate: (day: string) => void;
  /** Calendar names that repeat across accounts (print the account too). */
  sharedNames: Set<string>;
  emails: Record<string, string>;
  /** An event a link pointed at: scrolled into view and flashed once. */
  flash?: { id: string; day: string; nonce: number } | null;
  /** Room to keep clear at the bottom (a banner floating over it). */
  bottomInset?: number;
}): React.ReactElement {
  const { t } = useTheme();
  const list = useRef<FlatList<Block>>(null);
  const blocks = useMemo(
    () => agendaBlocks(view.events, min, max, [today, target.day], byDay),
    [view.events, byDay, min, max, today, target.day],
  );
  const indexOf = (day: string) =>
    Math.max(0, blocks.findIndex((block) => blockDays(block).includes(day)));
  const startIndex = useRef(indexOf(target.day)).current;
  // While the list scrolls itself, the days it passes are not the person's.
  const steering = useRef(false);
  const reported = useRef<string | null>(null);
  const visibleDay = useRef(onVisibleDay);
  visibleDay.current = onVisibleDay;

  // A scroll to a block the list has not measured yet lands short; jump
  // near it by the average row height and try again, a few times at most.
  const retries = useRef(0);
  const scrollTo = useCallback(
    (day: string, animated: boolean) => {
      const index = blocks.findIndex((block) => blockDays(block).includes(day));
      if (index < 0) return;
      steering.current = true;
      reported.current = day;
      retries.current = 0;
      list.current?.scrollToIndex({ index, animated, viewPosition: 0 });
      setTimeout(() => (steering.current = false), animated ? 650 : 400);
    },
    [blocks],
  );

  // The first scroll waits until the rows above the target have a size.
  const pendingStart = useRef(startIndex > 0);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    pendingStart.current = false;
    scrollTo(target.day, true);
  }, [target.nonce]);

  // Where each row sits, by index, for the day at the top of the list. A
  // row whose place changes lays out again and updates its entry.
  const tops = useRef<number[]>([]);
  const blocksRef = useRef(blocks);
  blocksRef.current = blocks;

  // The first scroll lands once the target day's row has its place: its
  // offset is known then, with every row above it already drawn.
  const Cell = useMemo(
    () =>
      function Cell({ index, onLayout, ...props }: any) {
        return (
          <View
            {...props}
            onLayout={(e) => {
              onLayout?.(e);
              tops.current[index] = e.nativeEvent.layout.y;
              if (!pendingStart.current || index !== startIndex) return;
              pendingStart.current = false;
              steering.current = true;
              list.current?.scrollToOffset({ offset: e.nativeEvent.layout.y, animated: false });
              setTimeout(() => (steering.current = false), 400);
            }}
          />
        );
      },
    [],
  );

  // While the list is dragged, coasts, or steers itself, a touch only stops
  // it; the row under the finger does not open (ScrollGuard).
  const dragging = useRef(false);
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const moving = useCallback(() => dragging.current || steering.current, []);
  const still = (delay: number) => {
    if (settle.current) clearTimeout(settle.current);
    settle.current = setTimeout(() => (dragging.current = false), delay);
  };
  const busy = () => {
    if (settle.current) clearTimeout(settle.current);
    dragging.current = true;
  };

  // The flashed event's row, measured inside its day: once the day has
  // scrolled to the top, a row still under the bottom edge scrolls up.
  const flashRow = useRef<{ y: number; height: number } | null>(null);
  const onFlashLayout = useCallback((y: number, h: number) => (flashRow.current = { y, height: h }), []);
  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => {
      const index = blocksRef.current.findIndex((block) => block.kind === "day" && block.day === flash.day);
      const top = tops.current[index];
      const row = flashRow.current;
      if (index < 0 || top === undefined || !row) return;
      const room = height.current - bottomInset - 24;
      if (row.y + row.height <= room) return;
      steering.current = true;
      list.current?.scrollToOffset({ offset: top + row.y - room / 3, animated: true });
      setTimeout(() => (steering.current = false), 650);
    }, 450);
    return () => clearTimeout(timer);
  }, [flash?.nonce]);

  // The day at the top follows the scroll either way: the first day whose
  // heading is in the top third of the list, else the day running across
  // the top edge. A run of empty days reports its first day.
  const height = useRef(0);
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (steering.current) return;
    const { contentOffset, layoutMeasurement } = e.nativeEvent;
    const band = (layoutMeasurement.height || height.current) / 3;
    const day = dayAtTop(blocksRef.current, tops.current, contentOffset.y, band);
    if (day && day !== reported.current) {
      reported.current = day;
      visibleDay.current(day);
    }
  };

  // Showing or hiding a calendar adds and removes rows above the top day.
  // The list holds its first visible row in place natively
  // (maintainVisibleContentPosition); once the rows have their new sizes it
  // also lines the top day's heading up with the top, so the strip and the
  // list agree on the day.
  // By ids: the view is rebuilt on every events change, the set is not.
  const visibleKey = view.visible.map((calendar) => calendar._id).join(" ");
  const calendarSet = useRef(visibleKey);
  const scrollToLatest = useRef(scrollTo);
  scrollToLatest.current = scrollTo;
  useEffect(() => {
    if (calendarSet.current === visibleKey) return;
    calendarSet.current = visibleKey;
    const day = reported.current ?? target.day;
    // The latest scrollTo, so it looks the day up in the new rows.
    const timer = setTimeout(() => scrollToLatest.current(day, false), 60);
    return () => clearTimeout(timer);
  }, [visibleKey]);

  return (
    <ScrollGuard.Provider value={moving}>
    <FlatList
      ref={list}
      data={blocks}
      keyExtractor={(block) => block.key}
      initialNumToRender={Math.min(blocks.length, startIndex + 12)}
      maxToRenderPerBatch={12}
      windowSize={11}
      onScroll={onScroll}
      onScrollBeginDrag={busy}
      // Without momentum the list is still once the finger lifts; a coast
      // that follows clears the timer and holds until it ends.
      onScrollEndDrag={() => still(80)}
      onMomentumScrollBegin={busy}
      onMomentumScrollEnd={() => still(0)}
      onLayout={(e) => (height.current = e.nativeEvent.layout.height)}
      maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
      scrollEventThrottle={48}
      CellRendererComponent={Cell}
      onScrollToIndexFailed={({ index, averageItemLength }) => {
        steering.current = true;
        list.current?.scrollToOffset({ offset: averageItemLength * index, animated: false });
        if (retries.current++ < 5)
          setTimeout(() => list.current?.scrollToIndex({ index, animated: false, viewPosition: 0 }), 60);
      }}
      contentContainerStyle={[styles.content, bottomInset > 40 && { paddingBottom: bottomInset }]}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={t.inkFaint} />
      }
      ListFooterComponent={
        <Text style={[styles.footer, { color: t.inkFaint }]}>
          Synced through {fullDate.format(localDayStart(max))}
        </Text>
      }
      renderItem={({ item }) => {
        if (item.kind === "month") {
          const date = localDayStart(`${item.month}-01`);
          return (
            <Text style={[styles.month, { color: t.ink }]} accessibilityRole="header">
              {item.month.slice(0, 4) === today.slice(0, 4) ? monthName.format(date) : monthYear.format(date)}
            </Text>
          );
        }
        if (item.kind === "empty") return <EmptyRun days={item.days} today={today} canCreate={canCreate} onCreate={onCreate} />;
        return (
          <DayBlock
            day={item.day}
            events={item.events}
            view={view}
            today={today}
            now={now}
            canCreate={canCreate}
            onOpenDay={onOpenDay}
            onCreate={onCreate}
            sharedNames={sharedNames}
            emails={emails}
            flashId={flash?.day === item.day ? flash.id : null}
            onFlashLayout={onFlashLayout}
          />
        );
      }}
    />
    </ScrollGuard.Provider>
  );
}

export function DayBlock({
  day,
  events,
  view,
  today,
  now,
  canCreate,
  onOpenDay,
  onCreate,
  sharedNames,
  emails,
  flashId,
  onFlashLayout,
}: {
  day: string;
  events: CalendarEvent[];
  view: CalendarView;
  today: string;
  now: number;
  canCreate: boolean;
  onOpenDay: (day: string) => void;
  onCreate: (day: string) => void;
  sharedNames: Set<string>;
  emails: Record<string, string>;
  /** An event in this day to flash once (a link pointed at it). */
  flashId?: string | null;
  /** Where the flashed row sits in this day, once it lays out. */
  onFlashLayout?: (y: number, height: number) => void;
}): React.ReactElement {
  const { t } = useTheme();
  const isToday = day === today;
  const past = day < today;
  const date = localDayStart(day);
  const booked = bookedMinutes(events, day);
  const live = events.some(
    (e) => !e.all_day && e.start <= now && e.end > now && e.my_response !== "declined",
  );
  // The now line sits before the first timed event still ahead, unless a
  // meeting in progress already says "Now".
  const nowIndex =
    isToday && !live
      ? (() => {
          const i = events.findIndex((e) => !e.all_day && e.start > now);
          return i < 0 ? events.length : i;
        })()
      : -1;

  return (
    <View style={[styles.day, past && { opacity: 0.75 }]}>
      <TapPressable
        onPress={() => onOpenDay(day)}
        accessibilityRole="button"
        accessibilityLabel={`${isToday ? "Today, " : ""}${fullDate.format(date)}, open day view`}
        style={styles.dayHead}
      >
        <Text style={[styles.dayNumber, { color: isToday ? t.accent : t.ink }]}>{Number(day.slice(8))}</Text>
        <Text style={[styles.dayName, { color: isToday ? t.accent : t.inkMuted }]}>
          {isToday ? "Today" : weekdayLong.format(date)}
        </Text>
        <View style={{ flex: 1 }} />
        {booked > 0 ? (
          <Text style={[styles.busy, { color: t.inkFaint }]}>
            {eventDuration({ start: 0, end: booked * 60_000 })} busy
          </Text>
        ) : null}
      </TapPressable>
      {events.length === 0 ? (
        <TapPressable
          disabled={!canCreate}
          onPress={() => onCreate(day)}
          accessibilityRole="button"
          accessibilityLabel={canCreate ? `New event ${isToday ? "today" : `on ${fullDate.format(date)}`}` : "Nothing scheduled"}
          style={styles.nothing}
        >
          <Text style={[styles.nothingText, { color: t.inkFaint }]}>Nothing scheduled</Text>
          {canCreate ? <Text style={[styles.add, { color: t.accent }]}>+ Add</Text> : null}
        </TapPressable>
      ) : null}
      {events.map((event, i) => (
        <React.Fragment key={event._id}>
          {i === nowIndex ? <NowLine now={now} /> : null}
          <EventRow
            event={event}
            day={day}
            calendar={eventCalendar(view, event)}
            now={now}
            showAccount={sharedNames.has(eventCalendar(view, event)?.summary ?? "")}
            accountEmail={emails[event.account_id]}
            flash={flashId === event._id}
            onLayout={flashId === event._id ? onFlashLayout : undefined}
          />
        </React.Fragment>
      ))}
      {nowIndex === events.length && events.length ? <NowLine now={now} /> : null}
    </View>
  );
}

function NowLine({ now }: { now: number }): React.ReactElement {
  const { t } = useTheme();
  return (
    <View style={styles.nowRow} accessibilityLabel={`Now, ${formatTime(now)}`}>
      <Text style={[styles.nowTime, { color: t.accent }]}>{formatTime(now)}</Text>
      <View style={[styles.nowDot, { backgroundColor: t.accent }]} />
      <View style={[styles.nowLine, { backgroundColor: t.accent }]} />
    </View>
  );
}

function EmptyRun({
  days,
  today,
  canCreate,
  onCreate,
}: {
  days: string[];
  today: string;
  canCreate: boolean;
  onCreate: (day: string) => void;
}): React.ReactElement {
  const { t } = useTheme();
  const first = days[0];
  const last = days[days.length - 1];
  const label =
    days.length === 1
      ? weekdayShort.format(localDayStart(first))
      : `${weekdayShort.format(localDayStart(first))} – ${weekdayShort.format(localDayStart(last))}`;
  // A past day takes a new event too: logging a meeting that already happened.
  return (
    <TapPressable
      disabled={!canCreate}
      onPress={() => onCreate(first)}
      accessibilityRole="button"
      accessibilityLabel={`${label}, nothing scheduled${canCreate ? ", add an event" : ""}`}
      style={({ pressed }) => [styles.run, { opacity: first < today ? 0.6 : 1, backgroundColor: pressed ? t.bgHover : "transparent" }]}
    >
      <View style={[styles.runRule, { backgroundColor: t.rule }]} />
      <Text style={[styles.runText, { color: t.inkFaint }]}>{label}</Text>
      <View style={[styles.runRule, { backgroundColor: t.rule }]} />
    </TapPressable>
  );
}

const styles = StyleSheet.create({
  content: { paddingBottom: 40 },
  month: {
    fontFamily: fonts.uiSemiBold,
    fontSize: 22,
    paddingHorizontal: 16,
    paddingTop: 26,
    paddingBottom: 4,
  },
  day: { paddingTop: 10, paddingBottom: 4 },
  dayHead: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 4,
  },
  dayNumber: { fontFamily: fonts.uiSemiBold, fontSize: 20, minWidth: 26 },
  dayName: { fontFamily: fonts.uiMedium, fontSize: 14 },
  busy: { fontFamily: fonts.mono, fontSize: 10.5 },
  nothing: { flexDirection: "row", gap: 10, paddingLeft: 16, paddingVertical: 10 },
  nothingText: { fontFamily: fonts.ui, fontSize: 13.5 },
  add: { fontFamily: fonts.uiSemiBold, fontSize: 13.5 },
  nowRow: { flexDirection: "row", alignItems: "center", paddingLeft: 16, paddingRight: 16, height: 18 },
  nowTime: { width: 64, fontFamily: fonts.mono, fontSize: 10.5 },
  nowDot: { width: 7, height: 7, borderRadius: 3.5, marginLeft: -2 },
  nowLine: { flex: 1, height: 1.5 },
  run: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  runRule: { flex: 1, height: StyleSheet.hairlineWidth },
  runText: { fontFamily: fonts.mono, fontSize: 11 },
  footer: { textAlign: "center", fontFamily: fonts.mono, fontSize: 10.5, paddingTop: 22 },
});
