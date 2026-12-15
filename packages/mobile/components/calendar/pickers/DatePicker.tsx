import React, { useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Reanimated, { FadeIn } from "react-native-reanimated";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { scheduleOnRN } from "react-native-worklets";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { localDayKey, localDayStart } from "@mail/shared/src/lib/calendar";
import { monthGrid, weekDays } from "@mail/shared/src/lib/calendarLayout";
import { fonts } from "../../../lib/theme";
import { useTheme } from "../../../lib/useTheme";
import { formatMonthTitle } from "../primitives";
import { addMonths, localeWeekStart } from "./timeParts";

const WEEK_START = localeWeekStart();
const weekdayLetter = new Intl.DateTimeFormat(undefined, { weekday: "narrow" });
const dayA11y = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });

/** A month of days to tap, for a form day "YYYY-MM-DD". Days before `min`
 *  are off (an end before its start); `rangeFrom` shades the days between it
 *  and the value, so the end picker shows the whole span. Swipe or the
 *  arrows turn the month. */
export function DatePicker({
  value,
  onChange,
  label,
  min,
  rangeFrom,
}: {
  value: string;
  onChange: (day: string) => void;
  /** Names the days for VoiceOver ("Start date"). */
  label: string;
  min?: string;
  rangeFrom?: string;
}): React.ReactElement {
  const { t } = useTheme();
  const [month, setMonth] = useState(value.slice(0, 7));
  // Follow the value when something else moves it to another month.
  useEffect(() => setMonth(value.slice(0, 7)), [value]);
  const weeks = useMemo(() => monthGrid(month, WEEK_START), [month]);
  const letters = useMemo(
    () => weekDays(weeks[0][0], WEEK_START).map((day) => weekdayLetter.format(localDayStart(day))),
    [weeks],
  );
  const today = localDayKey();
  const turn = (count: number) => {
    void Haptics.selectionAsync();
    setMonth((current) => addMonths(current, count));
  };
  const swipe = Gesture.Pan()
    .activeOffsetX([-24, 24])
    .failOffsetY([-14, 14])
    .onEnd((e) => {
      if (e.translationX < -48 || e.velocityX < -600) scheduleOnRN(turn, 1);
      else if (e.translationX > 48 || e.velocityX > 600) scheduleOnRN(turn, -1);
    });

  return (
    <View style={styles.wrap}>
      <View style={styles.head}>
        <Text style={[styles.month, { color: t.ink }]} accessibilityRole="header">
          {formatMonthTitle(month)}
        </Text>
        <Pressable
          hitSlop={10}
          onPress={() => turn(-1)}
          accessibilityRole="button"
          accessibilityLabel="Previous month"
          style={styles.arrow}
        >
          <Ionicons name="chevron-back" size={18} color={t.inkMuted} />
        </Pressable>
        <Pressable
          hitSlop={10}
          onPress={() => turn(1)}
          accessibilityRole="button"
          accessibilityLabel="Next month"
          style={styles.arrow}
        >
          <Ionicons name="chevron-forward" size={18} color={t.inkMuted} />
        </Pressable>
      </View>
      <View style={styles.week}>
        {letters.map((letter, i) => (
          <Text key={i} style={[styles.letter, { color: t.inkFaint }]} importantForAccessibility="no">
            {letter}
          </Text>
        ))}
      </View>
      <GestureDetector gesture={swipe}>
        <Reanimated.View key={month} entering={FadeIn.duration(140)}>
          {weeks.map((week) => (
            <View key={week[0]} style={styles.week}>
              {week.map((day) => {
                const inMonth = day.slice(0, 7) === month;
                const selected = day === value;
                const disabled = !!min && day < min;
                const inRange = !!rangeFrom && rangeFrom < value && day >= rangeFrom && day <= value;
                const isToday = day === today;
                const isFrom = !!rangeFrom && day === rangeFrom && !selected;
                return (
                  <View key={day} style={styles.cell}>
                    {inRange && (
                      <View
                        style={[
                          styles.range,
                          { backgroundColor: t.accentSoft },
                          day === rangeFrom && styles.rangeStart,
                          day === value && styles.rangeEnd,
                        ]}
                      />
                    )}
                    <Pressable
                      disabled={disabled}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        onChange(day);
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={`${label} ${dayA11y.format(localDayStart(day))}`}
                      accessibilityState={{ selected, disabled }}
                      style={({ pressed }) => [
                        styles.day,
                        selected && { backgroundColor: t.accent },
                        !selected && (isToday || isFrom) && { borderColor: t.accent, borderWidth: 1 },
                        pressed && !selected && { backgroundColor: t.bgHover },
                      ]}
                    >
                      <Text
                        style={[
                          styles.dayText,
                          {
                            color: selected
                              ? t.accentInk
                              : disabled
                                ? t.ruleStrong
                                : isToday
                                  ? t.accent
                                  : inMonth
                                    ? t.ink
                                    : t.inkFaint,
                          },
                          selected && { fontFamily: fonts.uiSemiBold },
                        ]}
                      >
                        {Number(day.slice(8))}
                      </Text>
                    </Pressable>
                  </View>
                );
              })}
            </View>
          ))}
        </Reanimated.View>
      </GestureDetector>
    </View>
  );
}

const CELL = 40;

const styles = StyleSheet.create({
  wrap: { paddingHorizontal: 10, paddingTop: 4, paddingBottom: 8 },
  head: { flexDirection: "row", alignItems: "center", paddingHorizontal: 6, paddingBottom: 6 },
  month: { flex: 1, fontFamily: fonts.uiSemiBold, fontSize: 15 },
  arrow: { width: 34, height: 30, alignItems: "center", justifyContent: "center" },
  week: { flexDirection: "row" },
  letter: {
    flex: 1,
    textAlign: "center",
    fontFamily: fonts.mono,
    fontSize: 10.5,
    paddingBottom: 4,
  },
  cell: { flex: 1, height: CELL, alignItems: "center", justifyContent: "center" },
  range: { position: "absolute", left: 0, right: 0, top: 3, bottom: 3 },
  rangeStart: { left: "50%" },
  rangeEnd: { right: "50%" },
  day: {
    width: CELL - 4,
    height: CELL - 4,
    borderRadius: (CELL - 4) / 2,
    alignItems: "center",
    justifyContent: "center",
  },
  dayText: { fontFamily: fonts.ui, fontSize: 15, fontVariant: ["tabular-nums"] },
});
