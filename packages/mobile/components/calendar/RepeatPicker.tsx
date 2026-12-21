import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import {
  type RepeatForm,
  type RepeatFreq,
  WEEKDAY_LONG,
  WEEKDAY_SHORT,
  repeatChoices,
  repeatUnit,
  weekdayOf,
} from "@mail/shared/src/lib/calendarRepeat";
import { fonts, type Theme } from "../../lib/theme";
import { useTheme } from "../../lib/useTheme";
import { FormRule } from "./EventFormParts";
import { DatePicker } from "./pickers/DatePicker";

/** The event form's repeat tray: the presets, then how often, which days
 *  and when it ends. The rule itself comes from shared lib/calendarRepeat,
 *  the same one the web composer builds. */
export function RepeatPicker({
  repeat,
  startDay,
  onChange,
}: {
  repeat: RepeatForm;
  startDay: string;
  onChange: (repeat: RepeatForm) => void;
}): React.ReactElement {
  const { t } = useTheme();
  const set = (patch: Partial<RepeatForm>) => {
    void Haptics.selectionAsync();
    onChange({ ...repeat, ...patch });
  };
  const start = Number.isFinite(weekdayOf(startDay)) ? weekdayOf(startDay) : 1;
  const repeating = repeat.freq !== "none" && repeat.freq !== "keep";
  const choices = [
    ...(repeat.freq === "keep" ? [{ value: "keep" as RepeatFreq, label: "As set in Google Calendar" }] : []),
    ...repeatChoices(startDay, repeat.freq === "weekly" ? repeat.days : undefined),
  ];
  return (
    <View>
      <FormRule />
      {choices.map((choice) => {
        const on = choice.value === repeat.freq;
        return (
          <Pressable
            key={choice.value}
            onPress={() =>
              set({
                freq: choice.value,
                interval: choice.value === repeat.freq ? repeat.interval : 1,
                days: choice.value === "weekly" && !repeat.days.includes(start) ? [start] : repeat.days.length ? repeat.days : [start],
              })
            }
            accessibilityRole="button"
            accessibilityLabel={choice.label}
            accessibilityState={{ selected: on }}
            style={({ pressed }) => [styles.option, pressed && { backgroundColor: t.bgHover }]}
          >
            <Text style={[styles.optionText, { color: t.ink }]}>{choice.label}</Text>
            {on && <Ionicons name="checkmark" size={18} color={t.accent} />}
          </Pressable>
        );
      })}
      {repeating && (
        <View style={[styles.detail, { borderTopColor: t.rule }]}>
          {repeat.freq !== "weekdays" && (
            <View style={styles.line}>
              <Text style={[styles.label, { color: t.inkMuted }]}>Every</Text>
              <Stepper
                t={t}
                value={repeat.interval}
                min={1}
                max={99}
                label="Repeat every"
                onChange={(interval) => set({ interval })}
              />
              <Text style={[styles.label, { color: t.inkMuted }]}>{repeatUnit(repeat.freq, repeat.interval)}</Text>
            </View>
          )}
          {repeat.freq === "weekly" && (
            <View style={styles.days} accessibilityLabel="Repeat on">
              {[1, 2, 3, 4, 5, 6, 0].map((day) => {
                const on = repeat.days.includes(day);
                return (
                  <Pressable
                    key={day}
                    onPress={() => set({ days: on ? repeat.days.filter((d) => d !== day) : [...repeat.days, day].sort() })}
                    accessibilityRole="button"
                    accessibilityLabel={WEEKDAY_LONG[day]}
                    accessibilityState={{ selected: on }}
                    style={[
                      styles.day,
                      { borderColor: on ? t.accent : t.rule, backgroundColor: on ? t.accent : "transparent" },
                    ]}
                  >
                    <Text style={[styles.dayText, { color: on ? t.accentInk : t.inkMuted }]}>
                      {WEEKDAY_SHORT[day].slice(0, 2)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          )}
          <View style={styles.line}>
            <Text style={[styles.label, { color: t.inkMuted }]}>Ends</Text>
            <View style={[styles.segmented, { borderColor: t.rule }]}>
              {(
                [
                  ["never", "Never"],
                  ["on", "On a date"],
                  ["after", "After"],
                ] as const
              ).map(([value, label]) => {
                const on = repeat.ends === value;
                return (
                  <Pressable
                    key={value}
                    onPress={() => set({ ends: value, until: value === "on" && !repeat.until ? startDay : repeat.until })}
                    accessibilityRole="button"
                    accessibilityLabel={`Ends ${label.toLowerCase()}`}
                    accessibilityState={{ selected: on }}
                    style={[styles.segment, on && { backgroundColor: t.bgSunken }]}
                  >
                    <Text style={[styles.segmentText, { color: on ? t.ink : t.inkMuted }]}>{label}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
          {repeat.ends === "after" && (
            <View style={styles.line}>
              <Stepper
                t={t}
                value={repeat.count}
                min={1}
                max={730}
                label="Number of times"
                onChange={(count) => set({ count })}
              />
              <Text style={[styles.label, { color: t.inkMuted }]}>{repeat.count === 1 ? "time" : "times"}</Text>
            </View>
          )}
          {repeat.ends === "on" && (
            <DatePicker
              value={repeat.until || startDay}
              label="Repeat ends on"
              min={startDay}
              onChange={(until) => set({ until })}
            />
          )}
        </View>
      )}
    </View>
  );
}

function Stepper({
  t,
  value,
  min,
  max,
  label,
  onChange,
}: {
  t: Theme;
  value: number;
  min: number;
  max: number;
  label: string;
  onChange: (value: number) => void;
}): React.ReactElement {
  const button = (delta: number, icon: "remove" | "add") => {
    const next = Math.min(max, Math.max(min, value + delta));
    return (
      <Pressable
        disabled={next === value}
        onPress={() => onChange(next)}
        hitSlop={6}
        accessibilityRole="button"
        accessibilityLabel={`${label} ${delta > 0 ? "more" : "fewer"}`}
        style={({ pressed }) => [styles.step, { borderColor: t.rule }, pressed && { backgroundColor: t.bgHover }]}
      >
        <Ionicons name={icon} size={16} color={next === value ? t.inkFaint : t.ink} />
      </Pressable>
    );
  };
  return (
    <View style={styles.stepper} accessibilityLabel={`${label}: ${value}`}>
      {button(-1, "remove")}
      <Text style={[styles.stepValue, { color: t.ink }]}>{value}</Text>
      {button(1, "add")}
    </View>
  );
}

const styles = StyleSheet.create({
  option: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 44,
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 12,
  },
  optionText: { flex: 1, fontFamily: fonts.ui, fontSize: 15 },
  detail: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 14, paddingVertical: 12, gap: 12 },
  line: { flexDirection: "row", alignItems: "center", gap: 10 },
  label: { fontFamily: fonts.ui, fontSize: 14.5 },
  days: { flexDirection: "row", justifyContent: "space-between" },
  day: { width: 38, height: 38, borderRadius: 19, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  dayText: { fontFamily: fonts.uiSemiBold, fontSize: 12.5 },
  segmented: { flexDirection: "row", borderWidth: 1, borderRadius: 9, overflow: "hidden", flexShrink: 1 },
  segment: { paddingHorizontal: 10, paddingVertical: 7 },
  segmentText: { fontFamily: fonts.uiMedium, fontSize: 13 },
  stepper: { flexDirection: "row", alignItems: "center", gap: 8 },
  step: { width: 32, height: 32, borderRadius: 16, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  stepValue: { minWidth: 26, textAlign: "center", fontFamily: fonts.uiSemiBold, fontSize: 15, fontVariant: ["tabular-nums"] },
});
