import React, { useMemo } from "react";
import { StyleSheet, View } from "react-native";
import { Wheel, WheelBand, type WheelItem } from "./Wheel";
import {
  hourOptions,
  joinTime,
  minuteOptions,
  splitTime,
  uses12HourClock,
  type Meridiem,
} from "./timeParts";

const HOUR12 = uses12HourClock();

/** Hour, minute (five minute stops) and, on a 12 hour clock, AM/PM wheels
 *  for a form time "HH:MM". `label` names it for VoiceOver ("Start"). */
export function TimePicker({
  value,
  onChange,
  label,
  step = 5,
}: {
  value: string;
  onChange: (time: string) => void;
  label: string;
  step?: number;
}): React.ReactElement {
  const parts = splitTime(value, HOUR12);
  const hours = useMemo<WheelItem<number>[]>(
    () =>
      hourOptions(HOUR12).map((hour) => ({
        value: hour,
        label: HOUR12 ? String(hour) : String(hour).padStart(2, "0"),
      })),
    [],
  );
  const minutes = useMemo<WheelItem<number>[]>(
    () =>
      minuteOptions(parts.minute, step).map((minute) => ({
        value: minute,
        label: String(minute).padStart(2, "0"),
        a11y: `${minute} minutes`,
      })),
    [parts.minute, step],
  );
  const meridiems: WheelItem<Meridiem>[] = [
    { value: "AM", label: "AM" },
    { value: "PM", label: "PM" },
  ];
  const set = (next: Partial<typeof parts>) => onChange(joinTime({ ...parts, ...next }, HOUR12));
  return (
    <View style={styles.wrap}>
      <View style={styles.inner}>
        <WheelBand />
        <Wheel items={hours} value={parts.hour} onChange={(hour) => set({ hour })} label={`${label} hour`} loop />
        <Wheel
          items={minutes}
          value={parts.minute}
          onChange={(minute) => set({ minute })}
          label={`${label} minute`}
          loop
        />
        {HOUR12 && (
          <Wheel
            items={meridiems}
            value={parts.meridiem}
            onChange={(meridiem) => set({ meridiem })}
            label={`${label} AM or PM`}
          />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: "center", paddingVertical: 6 },
  inner: { flexDirection: "row", gap: 6, paddingHorizontal: 10 },
});
