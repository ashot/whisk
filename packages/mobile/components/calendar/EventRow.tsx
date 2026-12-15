import React from "react";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { openEventScreen } from "../../lib/openEvent";
import type { Calendar, CalendarEvent } from "@mail/shared/src/lib/calendarTypes";
import {
  eventDuration,
  eventRelative,
  localDayStart,
  locationLabel,
  eventJoinUrl,
  utcDayStamp,
} from "@mail/shared/src/lib/calendar";
import { fonts } from "../../lib/theme";
import { useTheme } from "../../lib/useTheme";
import { FlashOverlay, calendarColor, formatTime, isTentative, useEventWriteState } from "./primitives";
import { TapPressable } from "./TapPressable";
import { eventPast, responseLabel } from "./agenda";

// One event in a day list: the time column, the calendar's color bar, the
// title, then one quiet line of where and whose. A meeting in progress says
// how long is left, an invitation says it wants an answer, a write that has
// not reached Google says so. Past events recede.

const DAY_MS = 86_400_000;

/** The spoken summary of an event row, for VoiceOver and for QA's labels. */
export function eventAccessibilityLabel(
  event: CalendarEvent,
  day: string,
  calendar: Calendar | undefined,
  now: number,
  extra: Array<string | null | false | undefined> = [],
): string {
  const time = event.all_day
    ? "All day"
    : `${formatTime(Math.max(event.start, localDayStart(day)))} to ${formatTime(event.end)}`;
  const response = responseLabel(event, eventPast(event, day, now));
  return [event.summary || "Untitled event", time, calendar?.summary, response, ...extra]
    .filter(Boolean)
    .join(", ");
}

export function EventRow({
  event,
  day,
  calendar,
  now,
  showAccount,
  accountEmail,
  flash,
  onLayout,
}: {
  event: CalendarEvent;
  /** The day this row sits under (clips multi-day events). */
  day: string;
  calendar: Calendar | undefined;
  now: number;
  /** Print the account beside the calendar name (names repeat across accounts). */
  showAccount?: boolean;
  accountEmail?: string;
  /** Flash the row once, so the eye finds it (a link pointed here). */
  flash?: boolean;
  onLayout?: (y: number, height: number) => void;
}): React.ReactElement {
  const { t } = useTheme();
  const write = useEventWriteState(event);
  const color = calendarColor(calendar, t);
  const declined = event.my_response === "declined";
  const dayStart = localDayStart(day);
  const live = !event.all_day && event.start <= now && event.end > now && !declined;
  const past = eventPast(event, day, now);
  const join = eventJoinUrl(event);
  const joinable = !!join && !declined && event.end > now && event.start <= now + 15 * 60_000;
  const response = responseLabel(event, past);
  const span = event.all_day ? Math.round((event.end - event.start) / DAY_MS) : 1;
  const dayOfSpan = event.all_day ? Math.round((utcDayStamp(day) - event.start) / DAY_MS) + 1 : 1;
  const continues = !event.all_day && event.start < dayStart;
  const tags = [
    // A write not yet at Google says so first, in the line the row already
    // has, so the row never grows or shrinks as it syncs.
    write && { label: write === "error" ? "Not saved" : "Saving…", color: write === "error" ? t.danger : t.inkFaint },
    live && { label: eventRelative(event, now)!, color: t.accent },
    response && !declined && {
      label: response,
      color: event.my_response === "needsAction" ? t.accent : t.inkMuted,
    },
    continues && { label: "Continues", color: t.inkMuted },
  ].filter(Boolean) as Array<{ label: string; color: string }>;
  const where = [
    calendar?.summary,
    showAccount && accountEmail,
    locationLabel(event.location),
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <View
      style={[styles.row, { opacity: past && !write ? 0.5 : 1 }]}
      onLayout={onLayout ? (e) => onLayout(e.nativeEvent.layout.y, e.nativeEvent.layout.height) : undefined}
    >
      {flash ? <FlashOverlay color={color} /> : null}
      <TapPressable
        onPress={() => openEventScreen(event._id)}
        accessibilityRole="button"
        accessibilityLabel={eventAccessibilityLabel(event, day, calendar, now, [
          live && "Happening now",
          write === "pending" && "Saving",
          write === "error" && "Not saved",
        ])}
        style={({ pressed }) => [
          styles.open,
          { backgroundColor: pressed ? t.bgHover : "transparent" },
        ]}
      >
        <View style={styles.time}>
          {event.all_day ? (
            <>
              <Text style={[styles.timeMain, { color: t.inkMuted }]}>All day</Text>
              {span > 1 ? (
                <Text style={[styles.timeSub, { color: t.inkFaint }]}>
                  {dayOfSpan} of {span}
                </Text>
              ) : null}
            </>
          ) : (
            <>
              <Text style={[styles.timeMain, { color: live ? t.accent : t.ink }]}>
                {continues ? "Earlier" : formatTime(event.start)}
              </Text>
              <Text style={[styles.timeSub, { color: t.inkFaint }]}>
                {eventDuration(event)}
              </Text>
            </>
          )}
        </View>
        <View
          style={[
            styles.bar,
            isTentative(event) || declined
              ? { borderColor: color, borderWidth: 1.5, backgroundColor: "transparent" }
              : { backgroundColor: color },
          ]}
        />
        <View style={styles.body}>
          <Text
            numberOfLines={2}
            style={[
              styles.title,
              {
                color: declined ? t.inkFaint : t.ink,
                textDecorationLine: declined ? "line-through" : "none",
              },
            ]}
          >
            {event.summary || "Untitled event"}
          </Text>
          {tags.length || where ? (
            <Text numberOfLines={1} style={[styles.where, { color: t.inkFaint }]}>
              {tags.map((tag, i) => (
                <Text key={i} style={[styles.tag, { color: tag.color }]}>
                  {tag.label}
                  {"   "}
                </Text>
              ))}
              {where}
            </Text>
          ) : null}
        </View>
      </TapPressable>
      {joinable ? (
        <Pressable
          onPress={() => void Linking.openURL(join!)}
          accessibilityRole="link"
          accessibilityLabel={`Join ${event.summary || "meeting"}`}
          hitSlop={8}
          style={({ pressed }) => [
            styles.join,
            {
              backgroundColor: live ? t.accent : t.accentSoft,
              transform: [{ scale: pressed ? 0.96 : 1 }],
            },
          ]}
        >
          <Text style={[styles.joinText, { color: live ? t.accentInk : t.accent }]}>Join</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center" },
  open: {
    flex: 1,
    flexDirection: "row",
    alignItems: "stretch",
    paddingLeft: 16,
    paddingRight: 12,
    paddingVertical: 9,
    gap: 10,
    minHeight: 52,
  },
  time: { width: 64, paddingTop: 1 },
  timeMain: { fontFamily: fonts.mono, fontSize: 12 },
  timeSub: { fontFamily: fonts.mono, fontSize: 10.5, marginTop: 2 },
  bar: { width: 4, borderRadius: 2 },
  body: { flex: 1, minWidth: 0, gap: 2 },
  title: { fontFamily: fonts.uiMedium, fontSize: 15, lineHeight: 19 },
  tag: { fontFamily: fonts.uiSemiBold, fontSize: 12 },
  where: { fontFamily: fonts.ui, fontSize: 12.5 },
  join: {
    marginRight: 14,
    paddingHorizontal: 14,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
  },
  joinText: { fontFamily: fonts.uiSemiBold, fontSize: 13 },
});
