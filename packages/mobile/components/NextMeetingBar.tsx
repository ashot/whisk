import React, { useMemo } from "react";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import { eventJoinUrl, eventRelative, locationLabel, meetingProvider, safeCalendarUrl } from "@mail/shared/src/lib/calendar";
import { eventCalendar, nextMeeting } from "@mail/shared/src/lib/calendarLayout";
import { fonts } from "../lib/theme";
import { useTheme } from "../lib/useTheme";
import { openEventScreen } from "../lib/openEvent";
import { calendarColor, formatTimeRange, useCalendarView, useNow } from "./calendar/primitives";

// The meeting that matters right now, above the inbox: one that is running,
// or one starting within the hour. Read from the local store, so it shows
// offline from the cached schedule. Tapping opens the event; the Join pill
// opens the call straight away.

const HORIZON_MS = 60 * 60_000;

export function NextMeetingBar(): React.ReactElement | null {
  const { t } = useTheme();
  const view = useCalendarView();
  const now = useNow(30_000);
  const next = useMemo(() => nextMeeting(view.events, now, HORIZON_MS), [view.events, now]);
  if (!next) return null;

  const { event, live } = next;
  const color = calendarColor(eventCalendar(view, event), t);
  const join = eventJoinUrl(event);
  const provider = meetingProvider(join);
  const when = eventRelative(event, now) ?? "";
  // A pasted call link is the Join pill; any other location, a site included, reads as the place.
  const where = event.location && safeCalendarUrl(event.location.trim()) !== join ? locationLabel(event.location) : null;
  const title = event.summary || "(no title)";

  return (
    <View style={[styles.wrap, { borderBottomColor: t.rule }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${live ? "Meeting now" : "Next meeting"}: ${title}, ${when}`}
        accessibilityHint="Opens the event"
        onPress={() => openEventScreen(event._id, "outside")}
        style={({ pressed }) => [styles.row, { backgroundColor: pressed ? t.bgHover : "transparent" }]}
      >
        <View style={[styles.stripe, { backgroundColor: color }]} />
        <View style={styles.text}>
          <Text numberOfLines={1} style={[styles.when, { color: live ? t.accent : t.inkMuted }]}>
            {when}
            <Text style={[styles.range, { color: t.inkFaint }]}>{"  ·  " + formatTimeRange(event)}</Text>
          </Text>
          <Text numberOfLines={1} style={[styles.title, { color: t.ink }]}>
            {title}
            {where ? <Text style={[styles.where, { color: t.inkFaint }]}>{"  " + where}</Text> : null}
          </Text>
        </View>
        {join ? (
          <Pressable
            accessibilityRole="link"
            accessibilityLabel={provider ? `Join ${provider}` : "Join meeting"}
            hitSlop={8}
            onPress={() => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              void Linking.openURL(join);
            }}
            style={({ pressed }) => [
              styles.join,
              {
                backgroundColor: live ? t.accent : "transparent",
                borderColor: live ? t.accent : t.ruleStrong,
                transform: [{ scale: pressed ? 0.96 : 1 }],
              },
            ]}
          >
            <Text style={[styles.joinText, { color: live ? t.accentInk : t.ink }]}>Join</Text>
          </Pressable>
        ) : null}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { borderBottomWidth: StyleSheet.hairlineWidth },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingLeft: 18,
    paddingRight: 16,
    paddingVertical: 10,
  },
  stripe: { width: 3, alignSelf: "stretch", borderRadius: 2 },
  text: { flex: 1, minWidth: 0, gap: 2 },
  // The relative time reads as words ("In 56m"); the clock range stays mono.
  when: { fontFamily: fonts.uiMedium, fontSize: 12 },
  range: { fontFamily: fonts.mono, fontSize: 10.5, letterSpacing: 0.4 },
  title: { fontFamily: fonts.uiSemiBold, fontSize: 14.5 },
  where: { fontFamily: fonts.ui, fontSize: 13 },
  join: {
    borderWidth: 1,
    borderRadius: 15,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  joinText: { fontFamily: fonts.uiSemiBold, fontSize: 13 },
});
