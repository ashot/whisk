import React from "react";
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import Reanimated, { FadeIn, FadeOut } from "react-native-reanimated";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import type { Calendar } from "@mail/shared/src/lib/calendarTypes";
import { calendarKey } from "@mail/shared/src/lib/calendar";
import { fonts } from "../../lib/theme";
import { useTheme } from "../../lib/useTheme";
import { CalendarDot, SectionHeader, calendarColor } from "./primitives";
import { DURATION_PRESETS, durationLabel } from "./pickers/timeParts";

// The composer's building blocks: a card of rows, a row with a label, the
// tappable date and time values, the duration presets and the calendar list.

/** A rounded group of rows, Settings' card look. */
export function FormCard({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}): React.ReactElement {
  const { t } = useTheme();
  return (
    <View style={[styles.card, { backgroundColor: t.bgRaised, borderColor: t.rule }, style]}>
      {children}
    </View>
  );
}

/** A hairline between rows inside a card. */
export function FormRule(): React.ReactElement {
  const { t } = useTheme();
  return <View style={[styles.rule, { backgroundColor: t.rule }]} />;
}

/** A labelled row: the label (and a muted note under it) on the left, the
 *  control on the right. */
export function FormRow({
  label,
  note,
  children,
  icon,
}: {
  label: string;
  note?: string | null;
  children?: React.ReactNode;
  icon?: keyof typeof Ionicons.glyphMap;
}): React.ReactElement {
  const { t } = useTheme();
  return (
    <View style={styles.row}>
      {icon && (
        <Ionicons
          name={icon}
          size={17}
          color={t.inkFaint}
          style={styles.rowIcon}
          accessibilityElementsHidden
          importantForAccessibility="no"
        />
      )}
      <View style={styles.rowLabel}>
        <Text style={[styles.label, { color: t.ink }]}>{label}</Text>
        {note ? <Text style={[styles.note, { color: t.inkFaint }]}>{note}</Text> : null}
      </View>
      <View style={styles.rowControl}>{children}</View>
    </View>
  );
}

/** A date or time shown as a tappable pill. Open while its picker shows;
 *  struck through when the end falls before the start. */
export function ValueChip({
  text,
  open,
  struck,
  onPress,
  accessibilityLabel,
}: {
  text: string;
  open: boolean;
  struck?: boolean;
  onPress: () => void;
  accessibilityLabel: string;
}): React.ReactElement {
  const { t } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityValue={{ text }}
      accessibilityState={{ expanded: open }}
      hitSlop={4}
      style={({ pressed }) => [
        styles.chip,
        { backgroundColor: open ? t.accentSoft : t.bgSunken },
        pressed && { opacity: 0.7 },
      ]}
    >
      <Text
        style={[
          styles.chipText,
          { color: struck ? t.danger : open ? t.accent : t.ink },
          struck && styles.struck,
        ]}
      >
        {text}
      </Text>
    </Pressable>
  );
}

/** The inline area a picker opens into under its row. */
export function PickerTray({ children }: { children: React.ReactNode }): React.ReactElement {
  return (
    <Reanimated.View entering={FadeIn.duration(160)} exiting={FadeOut.duration(100)}>
      {children}
    </Reanimated.View>
  );
}

/** One-tap lengths for a timed event. The chip matching the current length
 *  is filled; any other length shows as its own filled chip at the end. */
export function DurationPresets({
  minutes,
  onPick,
}: {
  minutes: number | null;
  onPick: (minutes: number) => void;
}): React.ReactElement {
  const { t } = useTheme();
  const custom =
    minutes !== null && minutes > 0 && !(DURATION_PRESETS as readonly number[]).includes(minutes)
      ? minutes
      : null;
  const choices = [...DURATION_PRESETS, ...(custom ? [custom] : [])];
  return (
    <View style={styles.presets} accessibilityLabel="Duration">
      {choices.map((value) => {
        const on = value === minutes;
        return (
          <Pressable
            key={value}
            disabled={value === custom}
            onPress={() => {
              void Haptics.selectionAsync();
              onPick(value);
            }}
            accessibilityRole="button"
            accessibilityLabel={`Lasts ${durationLabel(value)}`}
            accessibilityState={{ selected: on }}
            style={({ pressed }) => [
              styles.preset,
              {
                backgroundColor: on ? t.ink : "transparent",
                borderColor: on ? t.ink : t.rule,
              },
              pressed && !on && { backgroundColor: t.bgHover },
            ]}
          >
            <Text style={[styles.presetText, { color: on ? t.bg : t.inkMuted }]}>
              {durationLabel(value)}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** The calendars a new event can go to, one row each with its color,
 *  grouped under their account when more than one is connected. */
export function CalendarList({
  calendars,
  value,
  onPick,
  accountEmail,
}: {
  calendars: Calendar[];
  value: string;
  onPick: (key: string) => void;
  /** The account's address when it should show (several accounts), else null. */
  accountEmail: (calendar: Calendar) => string | null;
}): React.ReactElement {
  const { t } = useTheme();
  const groups: Array<{ email: string | null; rows: Calendar[] }> = [];
  for (const calendar of calendars) {
    const email = accountEmail(calendar);
    const group = groups.find((g) => g.email === email);
    if (group) group.rows.push(calendar);
    else groups.push({ email, rows: [calendar] });
  }
  return (
    <View style={styles.calendarList}>
      {groups.map((group) => (
        <View key={group.email ?? ""}>
          {group.email && <SectionHeader title={group.email} style={styles.calendarGroup} />}
          {group.rows.map((calendar) => {
            const key = calendarKey(calendar.account_id, calendar.google_id);
            const on = key === value;
            return (
              <Pressable
                key={key}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onPick(key);
                }}
                accessibilityRole="button"
                accessibilityLabel={`Calendar ${calendar.summary}${group.email ? `, ${group.email}` : ""}`}
                accessibilityState={{ selected: on }}
                style={({ pressed }) => [styles.calendarRow, pressed && { backgroundColor: t.bgHover }]}
              >
                <CalendarDot color={calendarColor(calendar, t)} size={10} />
                <Text numberOfLines={1} style={[styles.calendarName, { color: t.ink }]}>
                  {calendar.summary}
                </Text>
                {on && <Ionicons name="checkmark" size={18} color={t.accent} />}
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 12, overflow: "hidden" },
  rule: { height: StyleSheet.hairlineWidth, marginLeft: 14 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 50,
    paddingHorizontal: 14,
    paddingVertical: 8,
    gap: 10,
  },
  rowIcon: { width: 20 },
  rowLabel: { flexShrink: 1 },
  label: { fontFamily: fonts.ui, fontSize: 15 },
  note: { fontFamily: fonts.mono, fontSize: 10.5, marginTop: 2 },
  rowControl: { flex: 1, flexDirection: "row", justifyContent: "flex-end", alignItems: "center", gap: 6 },
  chip: { borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 },
  chipText: { fontFamily: fonts.uiMedium, fontSize: 15, fontVariant: ["tabular-nums"] },
  struck: { textDecorationLine: "line-through" },
  presets: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    paddingHorizontal: 14,
    paddingTop: 2,
    paddingBottom: 12,
  },
  preset: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 11, paddingVertical: 5 },
  presetText: { fontFamily: fonts.mono, fontSize: 12 },
  calendarList: { paddingBottom: 6 },
  calendarRow: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 44,
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  calendarGroup: { paddingTop: 10 },
  calendarName: { flex: 1, fontFamily: fonts.ui, fontSize: 15 },
});
