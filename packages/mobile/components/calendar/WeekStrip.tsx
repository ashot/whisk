import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import { addCalendarDays, localDayStart } from "@mail/shared/src/lib/calendar";
import { weekDays } from "@mail/shared/src/lib/calendarLayout";
import { fonts } from "../../lib/theme";
import { useTheme } from "../../lib/useTheme";
import { SwipePager } from "./SwipePager";

// Seven days under the header. The selected day is a filled disc, today is
// written in the accent, and up to three dots under each date say which
// calendars have something that day. Swipe for the neighbouring week; the
// selection keeps its weekday.

const narrowWeekday = new Intl.DateTimeFormat(undefined, { weekday: "narrow" });
const fullDate = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" });

export function WeekStrip({
  selected,
  today,
  min,
  max,
  weekStartsOn = 0,
  dots,
  onSelect,
}: {
  selected: string;
  today: string;
  min: string;
  max: string;
  weekStartsOn?: number;
  /** Day key → the colors of the calendars with events that day. */
  dots: Record<string, string[]>;
  onSelect: (day: string) => void;
}): React.ReactElement {
  const { t } = useTheme();
  const days = weekDays(selected, weekStartsOn);
  const clamp = (day: string) => (day < min ? min : day > max ? max : day);

  return (
    <SwipePager
      pageKey={days[0]}
      canPrev={days[0] > min}
      canNext={days[6] < max}
      onPrev={() => onSelect(clamp(addCalendarDays(selected, -7)))}
      onNext={() => onSelect(clamp(addCalendarDays(selected, 7)))}
      style={styles.pager}
    >
      <View style={styles.row} accessibilityRole="tablist">
        {days.map((day) => {
          const active = day === selected;
          const isToday = day === today;
          const out = day < min || day > max;
          const date = localDayStart(day);
          const colors = dots[day] ?? [];
          return (
            <Pressable
              key={day}
              disabled={out}
              onPress={() => {
                if (active) return;
                void Haptics.selectionAsync();
                onSelect(day);
              }}
              accessibilityRole="tab"
              accessibilityState={{ selected: active, disabled: out }}
              accessibilityLabel={`${isToday ? "Today, " : ""}${fullDate.format(date)}${
                colors.length ? "" : ", nothing scheduled"
              }`}
              style={styles.cell}
            >
              <Text style={[styles.weekday, { color: isToday ? t.accent : t.inkFaint }]}>
                {narrowWeekday.format(date)}
              </Text>
              <View
                style={[
                  styles.disc,
                  active && { backgroundColor: isToday ? t.accent : t.ink },
                ]}
              >
                <Text
                  style={[
                    styles.date,
                    {
                      color: active ? (isToday ? t.accentInk : t.bg) : isToday ? t.accent : t.ink,
                      fontFamily: active || isToday ? fonts.uiSemiBold : fonts.uiMedium,
                      opacity: out ? 0.3 : 1,
                    },
                  ]}
                >
                  {Number(day.slice(8))}
                </Text>
              </View>
              <View style={styles.dots}>
                {colors.slice(0, 3).map((color, i) => (
                  <View key={i} style={[styles.dot, { backgroundColor: color }]} />
                ))}
              </View>
            </Pressable>
          );
        })}
      </View>
    </SwipePager>
  );
}

const styles = StyleSheet.create({
  pager: { height: 74 },
  row: { flexDirection: "row", paddingHorizontal: 8 },
  cell: { flex: 1, alignItems: "center", paddingTop: 4, gap: 3 },
  weekday: { fontFamily: fonts.mono, fontSize: 10.5 },
  disc: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  date: { fontSize: 17 },
  dots: { flexDirection: "row", gap: 3, height: 5 },
  dot: { width: 5, height: 5, borderRadius: 2.5 },
});
