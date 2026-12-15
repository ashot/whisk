import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { router, useFocusEffect } from "expo-router";
import * as Haptics from "expo-haptics";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { scheduleOnRN } from "react-native-worklets";
import type { CalendarEvent } from "@mail/shared/src/lib/calendarTypes";
import { localDateTime, localDayStart, locationLabel } from "@mail/shared/src/lib/calendar";
import {
  dayLayout,
  eventCalendar,
  minuteOfDay,
  type CalendarView,
  type TimelineItem,
} from "@mail/shared/src/lib/calendarLayout";
import { fonts } from "../../lib/theme";
import { openEventScreen } from "../../lib/openEvent";
import { useTheme } from "../../lib/useTheme";
import { eventAccessibilityLabel } from "./EventRow";
import {
  HOUR_HEIGHT,
  MIN_MINUTES,
  TOP_INSET,
  blockHeight,
  blockHitSlops,
  initialMinute,
  landingMinute,
  minuteY,
} from "./timeline";
import { FlashOverlay } from "./primitives";
import {
  calendarColor,
  calendarTint,
  formatHour,
  formatTime,
  formatTimeRange,
  isTentative,
  useEventWriteState,
} from "./primitives";

// One day as a timeline: all-day events in a band on top, timed events as
// blocks on a 24 hour grid, side by side where they overlap. Today carries
// the now line. A tap on empty time opens a new event in that half hour and
// marks the slot while the composer is up.

const GUTTER = 54;
const HOURS = Array.from({ length: 24 }, (_, h) => h);

const y = minuteY;

function slotStart(day: string, minute: number): number {
  const hour = Math.floor(minute / 60);
  const min = minute % 60;
  const time = `${String(hour).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
  const at = localDateTime(day, time);
  return Number.isFinite(at) ? at : localDayStart(day) + minute * 60_000;
}

const clockFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

/** "3:31" for the now line's label: the clock without its AM or PM, which
 *  the hour labels around it already give. */
function shortClock(stamp: number): string {
  return clockFormat
    .formatToParts(stamp)
    .filter((part) => part.type !== "dayPeriod")
    .map((part) => part.value)
    .join("")
    .trim();
}

export function DayTimeline({
  view,
  day,
  today,
  now,
  canCreate,
  refreshing,
  onRefresh,
  focus,
  onFocused,
  flashId,
  bottomInset = 0,
}: {
  view: CalendarView;
  day: string;
  today: string;
  now: number;
  canCreate: boolean;
  refreshing: boolean;
  onRefresh: () => void;
  /** Scroll to this minute of the day (a just-saved event); a new nonce
   *  scrolls again. */
  focus?: { minute: number; nonce: number } | null;
  /** Called once the timeline has scrolled to `focus`, so the screen can
   *  drop it: a saved event is shown once, right after the save. */
  onFocused?: () => void;
  /** An event to flash once, so the eye finds it. */
  flashId?: string | null;
  /** Room to keep clear at the bottom (a banner floating over it). */
  bottomInset?: number;
}): React.ReactElement {
  const { t } = useTheme();
  const window = useWindowDimensions();
  const [width, setWidth] = useState(window.width);
  const [ghost, setGhost] = useState<number | null>(null);
  const layout = useMemo(() => dayLayout(view.events, day, MIN_MINUTES), [view.events, day]);
  const slops = useMemo(() => blockHitSlops(layout.timed), [layout]);
  // Each day opens at its own start; after that the scroll position is the
  // person's, and a layout change (an all-day band appearing above, the
  // screen coming back from the composer) puts it back where it was.
  const scroll = useRef<ScrollView>(null);
  // Visible hours, guessed from the window until the scroll view measures
  // itself; until the person scrolls, a new measure re-anchors the day.
  const viewport = useRef(((window.height - 320) / HOUR_HEIGHT) * 60);
  const moved = useRef(false);
  const opening = () => y(initialMinute(view.events, day, today, now, viewport.current));
  const [startY] = useState(opening);
  const offset = useRef(startY);
  const shownDay = useRef(day);
  useLayoutEffect(() => {
    if (shownDay.current === day) return;
    shownDay.current = day;
    moved.current = false;
    setGhost(null);
    offset.current = opening();
    scroll.current?.scrollTo({ y: offset.current, animated: false });
  }, [day]);
  // After the day change above, so a saved event on another day wins.
  useEffect(() => {
    if (!focus) return;
    moved.current = true;
    offset.current = y(landingMinute(view.events, day, focus.minute, viewport.current));
    scroll.current?.scrollTo({ y: offset.current, animated: true });
    onFocused?.();
  }, [focus?.nonce]);
  const holdOffset = () => scroll.current?.scrollTo({ y: offset.current, animated: false });

  // The marked slot clears when the composer closes.
  useFocusEffect(
    useCallback(() => {
      setGhost(null);
    }, []),
  );

  const isToday = day === today;
  const nowMinute = isToday ? minuteOfDay(now, day) : null;
  const columnsWidth = Math.max(0, width - GUTTER - 8);

  const create = (minute: number) => {
    if (!canCreate) return;
    const slot = Math.max(0, Math.min(23 * 60 + 30, Math.floor(minute / 30) * 30));
    void Haptics.selectionAsync();
    setGhost(slot);
    router.push(`/event/edit?day=${day}&start=${slotStart(day, slot)}`);
  };

  // A tap, never a swipe: the finger may not travel, so paging between
  // days can't open the composer.
  const tap = Gesture.Tap()
    .maxDistance(8)
    .onEnd((e, ok) => {
      if (ok) scheduleOnRN(create, (e.y / HOUR_HEIGHT) * 60);
    });

  return (
    <View style={styles.fill}>
      {layout.allDay.length ? (
        <View style={[styles.allDay, { borderBottomColor: t.rule }]}>
          <Text style={[styles.allDayLabel, { color: t.inkFaint }]}>{"all\nday"}</Text>
          <View style={styles.allDayList}>
            {layout.allDay.map((event) => (
              <AllDayChip key={event._id} event={event} day={day} view={view} now={now} flash={flashId === event._id} />
            ))}
          </View>
        </View>
      ) : null}
      <ScrollView
        ref={scroll}
        style={styles.fill}
        contentOffset={{ x: 0, y: startY }}
        onLayout={(e) => {
          viewport.current = (e.nativeEvent.layout.height / HOUR_HEIGHT) * 60;
          if (!moved.current) offset.current = opening();
          holdOffset();
        }}
        onScrollBeginDrag={() => (moved.current = true)}
        // Only the person's scrolling moves the held offset: an iOS clamp of
        // the opening offset before the content has its height must not.
        onScroll={(e) => {
          if (moved.current) offset.current = e.nativeEvent.contentOffset.y;
        }}
        scrollEventThrottle={32}
        contentContainerStyle={{ paddingBottom: Math.max(24, bottomInset) }}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={t.inkFaint} />}
      >
        <View
          style={{ height: 24 * HOUR_HEIGHT + 16, marginTop: TOP_INSET }}
          onLayout={(e) => {
            setWidth(e.nativeEvent.layout.width);
            holdOffset();
          }}
        >
          {HOURS.map((hour) => (
            <View key={hour} style={[styles.hour, { top: y(hour * 60) }]} pointerEvents="none">
              <Text style={[styles.hourLabel, { color: t.inkFaint }]}>
                {nowMinute !== null && Math.abs(nowMinute - hour * 60) < 14 ? "" : formatHour(hour)}
              </Text>
              <View style={[styles.hourRule, { backgroundColor: t.rule }]} />
            </View>
          ))}

          <GestureDetector gesture={tap}>
            <View
              style={[StyleSheet.absoluteFill, { left: GUTTER }]}
              accessible
              accessibilityRole="button"
              accessibilityLabel={canCreate ? "New event on this day" : "Day timeline"}
              accessibilityState={{ disabled: !canCreate }}
              onAccessibilityTap={() => create(nowMinute ?? initialMinute(view.events, day, today, now))}
            />
          </GestureDetector>

          {ghost !== null ? (
            <View
              pointerEvents="none"
              style={[
                styles.ghost,
                {
                  top: y(ghost),
                  height: y(30) - 2,
                  left: GUTTER + 2,
                  width: columnsWidth,
                  borderColor: t.accent,
                  backgroundColor: t.accentSoft,
                },
              ]}
            >
              <Text style={[styles.ghostText, { color: t.accent }]}>
                {formatTime(slotStart(day, ghost))}
              </Text>
            </View>
          ) : null}

          {/* The now line runs under the blocks (they are opaque), so it never
              strikes through a title; its dot and time sit on top. */}
          {nowMinute !== null ? (
            <View
              pointerEvents="none"
              style={[styles.nowLine, { top: y(nowMinute) - 1, backgroundColor: t.accent }]}
            />
          ) : null}

          {columnsWidth > 0
            ? layout.timed.map((item) => (
                <EventBlock
                  key={item.event._id}
                  item={item}
                  day={day}
                  view={view}
                  now={now}
                  flash={flashId === item.event._id}
                  left={GUTTER + 2 + (item.column / item.columns) * columnsWidth}
                  width={(item.span / item.columns) * columnsWidth - 2}
                  slop={slops[item.event._id]}
                />
              ))
            : null}

          {nowMinute !== null ? (
            <View
              pointerEvents="none"
              accessibilityLabel={`Now, ${formatTime(now)}`}
              style={[styles.now, { top: y(nowMinute) - 1 }]}
            >
              <Text style={[styles.nowLabel, { color: t.accent, backgroundColor: t.bg }]}>
                {shortClock(now)}
              </Text>
              <View style={[styles.nowDot, { backgroundColor: t.accent }]} />
            </View>
          ) : null}
        </View>
      </ScrollView>
    </View>
  );
}

function EventBlock({
  item,
  day,
  view,
  now,
  flash,
  left,
  width,
  slop,
}: {
  item: TimelineItem;
  day: string;
  view: CalendarView;
  now: number;
  flash?: boolean;
  left: number;
  width: number;
  /** How far the tap area reaches past the drawn block (blockHitSlops). */
  slop?: { top: number; bottom: number };
}): React.ReactElement {
  const { t, mode } = useTheme();
  const { event } = item;
  const calendar = eventCalendar(view, event);
  const color = calendarColor(calendar, t);
  const write = useEventWriteState(event);
  const declined = event.my_response === "declined";
  const tentative = isTentative(event);
  const past = event.end <= now;
  const top = y(item.startMinute);
  // A 15 minute block draws one line tall (blockHeight) and takes a 44pt
  // tap through its hit slop.
  const height = blockHeight(item);
  const roomy = height >= 40;
  const compact = height < 30;
  // Side by side with another event the title matters more than the time
  // (the gutter gives that): it takes every line the block has, and the
  // time follows only if a line is left over.
  const narrow = roomy && item.columns > 1;
  const location = locationLabel(event.location);
  const timeLine =
    write === "error" ? "Not saved" : write === "pending" ? "Saving…" : formatTimeRange(event, day);

  return (
    <Pressable
      onPress={() => openEventScreen(event._id)}
      accessibilityRole="button"
      accessibilityLabel={eventAccessibilityLabel(event, day, calendar, now, [
        write === "pending" && "Saving",
        write === "error" && "Not saved",
      ])}
      hitSlop={slop ? { top: slop.top, bottom: slop.bottom } : undefined}
      style={({ pressed }) => [
        styles.block,
        {
          top,
          left,
          width,
          height,
          // Opaque under the tint, so the now line and hour rules beneath
          // never show through a title.
          backgroundColor: t.bg,
          transform: [{ scale: pressed ? 0.98 : 1 }],
          borderTopLeftRadius: item.continuesBefore ? 0 : 6,
          borderTopRightRadius: item.continuesBefore ? 0 : 6,
          borderBottomLeftRadius: item.continuesAfter ? 0 : 6,
          borderBottomRightRadius: item.continuesAfter ? 0 : 6,
        },
      ]}
    >
      <View
        style={[
          styles.blockFace,
          {
            opacity: declined ? 0.45 : past && !write ? 0.6 : 1,
            backgroundColor: tentative
              ? calendarTint(color, t, mode === "dark" ? 0.1 : 0.07)
              : calendarTint(color, t, mode === "dark" ? 0.3 : 0.2),
            borderColor: write === "error" ? t.danger : tentative ? color : "transparent",
            borderStyle: tentative ? "dashed" : "solid",
            borderLeftColor: write === "error" ? t.danger : color,
            paddingVertical: compact ? 1 : 3,
            justifyContent: compact ? "center" : "flex-start",
            borderTopLeftRadius: item.continuesBefore ? 0 : 6,
            borderTopRightRadius: item.continuesBefore ? 0 : 6,
            borderBottomLeftRadius: item.continuesAfter ? 0 : 6,
            borderBottomRightRadius: item.continuesAfter ? 0 : 6,
          },
        ]}
      >
        <Text
          numberOfLines={
            narrow
              ? Math.max(1, Math.floor((height - 6) / 16))
              : roomy
                ? Math.max(1, Math.floor((height - 22) / 16))
                : 1
          }
          style={[
            styles.blockTitle,
            {
              color: t.ink,
              textDecorationLine: declined ? "line-through" : "none",
              fontSize: roomy ? 13 : 11.5,
              lineHeight: roomy ? 16 : 14,
            },
          ]}
        >
          {event.summary || "Untitled event"}
          {!roomy && item.columns === 1 ? (
            <Text style={[styles.blockTime, { color: t.inkMuted }]}>  {formatTime(event.start)}</Text>
          ) : null}
          {narrow ? (
            <Text style={[styles.blockTime, { color: t.inkMuted }]}>
              {"\n"}
              {timeLine}
            </Text>
          ) : null}
        </Text>
        {roomy && !narrow ? (
          <Text numberOfLines={1} style={[styles.blockTime, { color: t.inkMuted }]}>
            {timeLine}
            {height >= 64 && location ? ` · ${location}` : ""}
          </Text>
        ) : null}
        {flash ? <FlashOverlay color={color} /> : null}
      </View>
    </Pressable>
  );
}

function AllDayChip({
  event,
  day,
  view,
  now,
  flash,
}: {
  event: CalendarEvent;
  day: string;
  view: CalendarView;
  now: number;
  flash?: boolean;
}): React.ReactElement {
  const { t, mode } = useTheme();
  const calendar = eventCalendar(view, event);
  const color = calendarColor(calendar, t);
  const write = useEventWriteState(event);
  const tentative = isTentative(event);
  const declined = event.my_response === "declined";
  return (
    <Pressable
      onPress={() => openEventScreen(event._id)}
      accessibilityRole="button"
      accessibilityLabel={eventAccessibilityLabel(event, day, calendar, now, [
        write === "pending" && "Saving",
        write === "error" && "Not saved",
      ])}
      style={({ pressed }) => [
        styles.chip,
        {
          opacity: declined ? 0.45 : 1,
          backgroundColor: calendarTint(color, t, tentative ? 0.08 : mode === "dark" ? 0.3 : 0.2),
          borderColor: write === "error" ? t.danger : tentative ? color : "transparent",
          borderStyle: tentative ? "dashed" : "solid",
          transform: [{ scale: pressed ? 0.97 : 1 }],
        },
      ]}
    >
      <View style={[styles.chipBar, { backgroundColor: color }]} />
      <Text numberOfLines={1} style={[styles.chipText, { color: t.ink }]}>
        {event.summary || "Untitled event"}
      </Text>
      {write ? (
        <Text style={[styles.chipState, { color: write === "error" ? t.danger : t.inkFaint }]}>
          {write === "error" ? "Not saved" : "Saving…"}
        </Text>
      ) : null}
      {flash ? <FlashOverlay color={color} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  allDay: {
    flexDirection: "row",
    alignItems: "flex-start",
    paddingVertical: 6,
    paddingRight: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  // Right-aligned on the hour labels' edge; the chips start where the
  // timeline's blocks do.
  allDayLabel: {
    width: GUTTER - 6,
    marginRight: 8,
    paddingTop: 1,
    paddingRight: 8,
    textAlign: "right",
    fontFamily: fonts.mono,
    fontSize: 10,
    lineHeight: 12,
  },
  allDayList: { flex: 1, gap: 4 },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    minHeight: 26,
    borderRadius: 6,
    borderWidth: 1,
    paddingRight: 8,
    overflow: "hidden",
  },
  chipBar: { width: 3, alignSelf: "stretch" },
  chipText: { flex: 1, fontFamily: fonts.uiMedium, fontSize: 13 },
  chipState: { fontFamily: fonts.mono, fontSize: 10 },
  hour: { position: "absolute", left: 0, right: 0, flexDirection: "row", alignItems: "center", height: 14, marginTop: -7 },
  hourLabel: { width: GUTTER - 6, textAlign: "right", paddingRight: 8, fontFamily: fonts.mono, fontSize: 10 },
  hourRule: { flex: 1, height: StyleSheet.hairlineWidth },
  ghost: {
    position: "absolute",
    borderRadius: 6,
    borderWidth: 1.5,
    paddingHorizontal: 7,
    paddingTop: 3,
  },
  ghostText: { fontFamily: fonts.mono, fontSize: 11 },
  block: { position: "absolute" },
  blockTitle: { fontFamily: fonts.uiSemiBold, lineHeight: 16 },
  blockTime: { fontFamily: fonts.mono, fontSize: 10.5, marginTop: 1 },
  now: { position: "absolute", left: 0, right: 0, height: 2, flexDirection: "row", alignItems: "center" },
  nowLabel: {
    position: "absolute",
    left: 0,
    width: GUTTER - 6,
    textAlign: "right",
    paddingRight: 8,
    fontFamily: fonts.mono,
    fontSize: 10,
    top: -6,
    lineHeight: 14,
  },
  nowDot: { position: "absolute", left: GUTTER - 4, width: 8, height: 8, borderRadius: 4, top: -3 },
  nowLine: { position: "absolute", left: GUTTER, right: 8, height: 2 },
  blockFace: {
    flex: 1,
    borderWidth: 1,
    borderLeftWidth: 3,
    paddingHorizontal: 6,
    paddingVertical: 3,
    overflow: "hidden",
  },
});
