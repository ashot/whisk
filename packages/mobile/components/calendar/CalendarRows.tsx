import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { mailStore } from "@mail/shared/src/store/mailStore";
import { calendarKey, writableCalendar } from "@mail/shared/src/lib/calendar";
import type { Calendar } from "@mail/shared/src/lib/calendarTypes";
import { fonts } from "../../lib/theme";
import { useTheme } from "../../lib/useTheme";
import { calendarColor, inkOn } from "./primitives";

// The pieces of a list of calendars to show or hide, shared by the
// Calendars sheet over the calendar and Settings → Shown calendars, so both
// read the same. A toggle is a synced preference written locally first.

/** What a calendar is, beside its name: "Read-only" when events can't be
 *  added to it, else "Primary" for the account's own calendar. */
export function calendarTag(calendar: Calendar): string | null {
  if (!writableCalendar(calendar)) return "Read-only";
  return calendar.primary ? "Primary" : null;
}

/** One calendar with its color as a checkbox: filled when shown. */
export function CalendarToggleRow({
  calendar,
  shown,
  last,
}: {
  calendar: Calendar;
  shown: boolean;
  last: boolean;
}): React.ReactElement {
  const { t } = useTheme();
  const color = calendarColor(calendar, t);
  const name = calendar.summary || "Untitled calendar";
  const tag = calendarTag(calendar);
  return (
    <Pressable
      onPress={() => {
        void Haptics.selectionAsync();
        (mailStore.getState() as any).toggleCalendar(calendarKey(calendar.account_id, calendar.google_id));
      }}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: shown }}
      accessibilityLabel={`${name}${tag ? `, ${tag.toLowerCase()}` : ""}`}
      style={({ pressed }) => [
        styles.row,
        !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.rule },
        { backgroundColor: pressed ? t.bgHover : "transparent" },
      ]}
    >
      <View style={[styles.check, shown ? { backgroundColor: color, borderColor: color } : { borderColor: color }]}>
        {shown ? <Ionicons name="checkmark" size={14} color={calendar.foreground || inkOn(color)} /> : null}
      </View>
      <Text numberOfLines={1} style={[styles.name, { color: shown ? t.ink : t.inkMuted }]}>
        {name}
      </Text>
      {tag ? <Text style={[styles.tag, { color: t.inkFaint }]}>{tag}</Text> : null}
    </Pressable>
  );
}

/** An account's heading inside its card: the address, and how many of its
 *  calendars show. */
export function CalendarAccountHead({
  email,
  shown,
  total,
}: {
  email: string;
  shown: number;
  total: number;
}): React.ReactElement {
  const { t } = useTheme();
  return (
    <View style={[styles.head, { borderBottomColor: t.rule }]}>
      <Text numberOfLines={1} style={[styles.email, { color: t.inkMuted }]}>
        {email}
      </Text>
      {total > 0 ? (
        <Text style={[styles.count, { color: t.inkFaint }]}>
          {shown}/{total} shown
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 14, minHeight: 48, paddingVertical: 8 },
  check: { width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, alignItems: "center", justifyContent: "center" },
  name: { flex: 1, fontFamily: fonts.uiMedium, fontSize: 15 },
  tag: { fontFamily: fonts.mono, fontSize: 10.5 },
  head: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: 8,
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  email: { flex: 1, fontFamily: fonts.mono, fontSize: 11.5 },
  count: { fontFamily: fonts.mono, fontSize: 10.5 },
});
