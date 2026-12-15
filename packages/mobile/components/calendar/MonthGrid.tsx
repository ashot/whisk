import React, { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import { localDayStart } from "@mail/shared/src/lib/calendar";
import { monthGrid, weekDays } from "@mail/shared/src/lib/calendarLayout";
import { fonts } from "../../lib/theme";
import { useTheme } from "../../lib/useTheme";
import { SwipePager } from "./SwipePager";
import { horizonNote } from "./horizon";

// A month of whole weeks. Each date carries up to three calendar dots; the
// selected date is a filled disc, today is in the accent, days of the
// neighbouring months and days outside the synced window recede. Swipe for
// the neighbouring month.

const narrowWeekday = new Intl.DateTimeFormat(undefined, { weekday: "narrow" });
const fullDate = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" });

export function MonthGrid({
  month,
  selected,
  today,
  min,
  max,
  weekStartsOn = 0,
  dots,
  onSelect,
  onMonth,
}: {
  /** "YYYY-MM" */
  month: string;
  selected: string;
  today: string;
  min: string;
  max: string;
  weekStartsOn?: number;
  dots: Record<string, string[]>;
  onSelect: (day: string) => void;
  onMonth: (delta: 1 | -1) => void;
}): React.ReactElement {
  const { t } = useTheme();
  const weeks = monthGrid(month, weekStartsOn);
  const header = weekDays(weeks[0][0], weekStartsOn);
  // Days past the synced window can't open; the note says why, and a tap
  // on one of them draws the eye to it.
  const note = horizonNote(month, min, max);
  const [nudged, setNudged] = useState(false);
  useEffect(() => setNudged(false), [month]);

  return (
    <View>
      <View style={styles.week}>
        {header.map((day) => (
          <Text key={day} style={[styles.weekday, { color: t.inkFaint }]}>
            {narrowWeekday.format(localDayStart(day))}
          </Text>
        ))}
      </View>
      <SwipePager
        pageKey={month}
        canPrev={month > min.slice(0, 7)}
        canNext={month < max.slice(0, 7)}
        onPrev={() => onMonth(-1)}
        onNext={() => onMonth(1)}
      >
        <View accessibilityLabel="Month">
          {weeks.map((week) => (
            <View key={week[0]} style={styles.week}>
              {week.map((day) => {
                const inMonth = day.slice(0, 7) === month;
                const out = day < min || day > max;
                const active = day === selected;
                const isToday = day === today;
                const colors = dots[day] ?? [];
                return (
                  <Pressable
                    key={day}
                    onPress={() => {
                      if (out) {
                        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
                        setNudged(true);
                        return;
                      }
                      if (active) return;
                      void Haptics.selectionAsync();
                      onSelect(day);
                    }}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active, disabled: out }}
                    accessibilityLabel={`${isToday ? "Today, " : ""}${fullDate.format(localDayStart(day))}${
                      colors.length ? ", has events" : ""
                    }`}
                    style={styles.cell}
                  >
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
                            color: active
                              ? isToday
                                ? t.accentInk
                                : t.bg
                              : isToday
                                ? t.accent
                                : inMonth
                                  ? t.ink
                                  : t.inkFaint,
                            fontFamily: active || isToday ? fonts.uiSemiBold : fonts.ui,
                            opacity: out ? 0.3 : inMonth ? 1 : 0.6,
                          },
                        ]}
                      >
                        {Number(day.slice(8))}
                      </Text>
                    </View>
                    <View style={styles.dots}>
                      {colors.slice(0, 3).map((color, i) => (
                        <View
                          key={i}
                          style={[styles.dot, { backgroundColor: color, opacity: inMonth ? 1 : 0.5 }]}
                        />
                      ))}
                    </View>
                  </Pressable>
                );
              })}
            </View>
          ))}
        </View>
      </SwipePager>
      {note ? (
        <Text
          style={[styles.note, { color: nudged ? t.ink : t.inkFaint }]}
          accessibilityLiveRegion={nudged ? "polite" : "none"}
        >
          {note}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  week: { flexDirection: "row", paddingHorizontal: 8 },
  weekday: { flex: 1, textAlign: "center", fontFamily: fonts.mono, fontSize: 10.5, paddingVertical: 4 },
  cell: { flex: 1, alignItems: "center", height: 48, paddingTop: 3, gap: 2 },
  disc: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center" },
  date: { fontSize: 16 },
  dots: { flexDirection: "row", gap: 3, height: 5 },
  dot: { width: 5, height: 5, borderRadius: 2.5 },
  note: { textAlign: "center", fontFamily: fonts.mono, fontSize: 10.5, paddingTop: 4 },
});
