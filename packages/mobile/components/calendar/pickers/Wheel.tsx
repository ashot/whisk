import React, { useCallback, useEffect, useRef } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import Reanimated, {
  interpolate,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  type SharedValue,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import * as Haptics from "expo-haptics";
import { fonts } from "../../../lib/theme";
import { useTheme } from "../../../lib/useTheme";
import { WHEEL_DECELERATION, itemAt, nearestRow, restRow } from "./wheelMath";

// One column of a picker wheel, in JS: a snapping scroll view whose rows fade
// with their distance from the centre band. A tick of haptics as each row
// crosses the band, the value committed once the wheel settles, and every row
// a button so a tap (or VoiceOver, or a test driver) picks it directly.

export const WHEEL_ROW = 36;
const VISIBLE = 5;
const PAD = WHEEL_ROW * Math.floor(VISIBLE / 2);

export type WheelItem<T> = { value: T; label: string; a11y?: string };

function WheelRow({
  index,
  label,
  a11y,
  selected,
  hidden,
  y,
  onPress,
  color,
}: {
  index: number;
  label: string;
  a11y: string;
  selected: boolean;
  /** Off the visible five rows: kept out of the accessibility tree so a tap
   *  by label never lands on a row scrolled under something else. */
  hidden: boolean;
  y: SharedValue<number>;
  onPress: () => void;
  color: string;
}): React.ReactElement {
  const style = useAnimatedStyle(() => {
    const distance = Math.abs(y.get() - index * WHEEL_ROW) / WHEEL_ROW;
    return {
      opacity: interpolate(distance, [0, 1, 2, 3], [1, 0.5, 0.22, 0.1], "clamp"),
      transform: [{ scale: interpolate(distance, [0, 2], [1, 0.9], "clamp") }],
    };
  });
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={a11y}
      accessibilityState={{ selected }}
      accessibilityElementsHidden={hidden}
      importantForAccessibility={hidden ? "no-hide-descendants" : "auto"}
      style={styles.row}
    >
      <Reanimated.Text style={[styles.rowText, { color }, style]}>{label}</Reanimated.Text>
    </Pressable>
  );
}

// A looping wheel repeats its items this many times and keeps the middle
// copy under the band: each settle jumps back to the same row there, which
// shows nothing, so the wheel turns past either end the way iOS wheels do.
const LOOP_COPIES = 7;

export function Wheel<T extends string | number>({
  items,
  value,
  onChange,
  label,
  width = 64,
  loop = false,
}: {
  items: WheelItem<T>[];
  value: T;
  onChange: (value: T) => void;
  /** What the column picks, for VoiceOver ("Start hour"). */
  label: string;
  width?: number;
  /** Turn past the last item back to the first (hours, minutes). */
  loop?: boolean;
}): React.ReactElement {
  const { t } = useTheme();
  const reduced = useReducedMotion();
  const ref = useRef<Reanimated.ScrollView>(null);
  const n = items.length;
  const copies = loop ? LOOP_COPIES : 1;
  const total = n * copies;
  // Row `i` of the middle copy, where the wheel rests.
  const home = (i: number) => restRow(i, n, copies);
  const index = Math.max(0, items.findIndex((item) => item.value === value));
  const y = useSharedValue(home(index) * WHEEL_ROW);
  const lastTick = useSharedValue(home(index));
  const active = useSharedValue(false);
  const latest = useRef({ items, value, onChange, loop });
  latest.current = { items, value, onChange, loop };
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recentreTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Back to the same row in the middle copy, without a visible move.
  const recentre = useCallback(
    (offset: number) => {
      const { items, loop } = latest.current;
      if (!loop || !items.length) return;
      const row = Math.round(offset / WHEEL_ROW);
      const rest = restRow(itemAt(row, items.length), items.length, LOOP_COPIES);
      if (row === rest) return;
      lastTick.set(rest);
      y.set(rest * WHEEL_ROW);
      ref.current?.scrollTo({ y: rest * WHEEL_ROW, animated: false });
    },
    [lastTick, y],
  );

  const commit = useCallback((offset: number) => {
    if (settleTimer.current) clearTimeout(settleTimer.current);
    settleTimer.current = null;
    active.set(false);
    const { items, value, onChange, loop } = latest.current;
    const count = items.length * (loop ? LOOP_COPIES : 1);
    const row = Math.min(count - 1, Math.max(0, Math.round(offset / WHEEL_ROW)));
    const item = items[itemAt(row, items.length)];
    recentre(offset);
    if (item && item.value !== value) onChange(item.value);
  }, [active, recentre]);
  const tick = useCallback(() => void Haptics.selectionAsync(), []);
  // A drag released without a fling may not decelerate, so no momentum end
  // arrives; the scroll view still glides to the nearest row on its own.
  // Settle once the wheel has stopped on a row (or after about two seconds),
  // reading where it stopped rather than where the finger let go, unless
  // momentum takes over first.
  const released = useCallback(
    (offset: number) => {
      if (settleTimer.current) clearTimeout(settleTimer.current);
      let seen = offset;
      let checks = 0;
      const check = () => {
        const now = y.get();
        const onRow = Math.abs(now / WHEEL_ROW - Math.round(now / WHEEL_ROW)) < 0.02;
        if ((Math.abs(now - seen) < 0.5 && onRow) || ++checks >= 15) {
          commit(now);
          return;
        }
        seen = now;
        settleTimer.current = setTimeout(check, 140);
      };
      settleTimer.current = setTimeout(check, 140);
    },
    [commit, y],
  );
  const momentumStarted = useCallback(() => {
    if (settleTimer.current) clearTimeout(settleTimer.current);
    settleTimer.current = null;
    if (recentreTimer.current) clearTimeout(recentreTimer.current);
    recentreTimer.current = null;
  }, []);
  useEffect(() => () => {
    if (settleTimer.current) clearTimeout(settleTimer.current);
    if (recentreTimer.current) clearTimeout(recentreTimer.current);
  }, []);

  const onScroll = useAnimatedScrollHandler({
    onScroll: (e) => {
      y.set(e.contentOffset.y);
      const i = Math.round(e.contentOffset.y / WHEEL_ROW);
      if (i !== lastTick.get()) {
        lastTick.set(i);
        if (active.get()) scheduleOnRN(tick);
      }
    },
    onBeginDrag: () => {
      active.set(true);
      scheduleOnRN(momentumStarted);
    },
    onEndDrag: (e) => {
      scheduleOnRN(released, e.contentOffset.y);
    },
    onMomentumBegin: () => {
      scheduleOnRN(momentumStarted);
    },
    onMomentumEnd: (e) => {
      // Programmatic scrolls (following the value) end here too; only a
      // wheel the finger moved commits.
      if (!active.get()) return;
      active.set(false);
      scheduleOnRN(commit, e.contentOffset.y);
    },
  });

  // Follow a value set from outside (a duration preset, the end carried
  // along with a new start, a tapped row) unless a finger is on the wheel.
  // A looping wheel turns the short way round and then recentres.
  const lastCount = useRef(total);
  useEffect(() => {
    if (active.get() || !n) return;
    const resized = lastCount.current !== total;
    lastCount.current = total;
    const centred = Math.round(y.get() / WHEEL_ROW);
    if (resized) {
      // The minute stops changed (an off-stop minute came or went): the
      // copies moved, so jump straight to the value.
      lastTick.set(home(index));
      y.set(home(index) * WHEEL_ROW);
      ref.current?.scrollTo({ y: home(index) * WHEEL_ROW, animated: false });
      return;
    }
    if (loop ? itemAt(centred, n) === index : centred === index) return;
    const target = loop ? nearestRow(centred, index, n, copies) : home(index);
    lastTick.set(target);
    ref.current?.scrollTo({ y: target * WHEEL_ROW, animated: !reduced });
    if (loop && target !== home(index)) {
      if (recentreTimer.current) clearTimeout(recentreTimer.current);
      recentreTimer.current = setTimeout(() => {
        recentreTimer.current = null;
        if (!active.get()) recentre(target * WHEEL_ROW);
      }, reduced ? 0 : 450);
    }
  }, [index, total, reduced, active, y, lastTick, loop]);

  // A tapped row becomes the value; the effect above scrolls it to the band.
  const pick = (row: number) => {
    void Haptics.selectionAsync();
    const item = items[row % n];
    if (item && item.value !== value) onChange(item.value);
  };

  const rest = home(index);
  return (
    <View style={{ width, height: WHEEL_ROW * VISIBLE }} accessibilityLabel={label}>
      <Reanimated.ScrollView
        ref={ref}
        onScroll={onScroll}
        scrollEventThrottle={16}
        showsVerticalScrollIndicator={false}
        snapToInterval={WHEEL_ROW}
        decelerationRate={WHEEL_DECELERATION}
        contentOffset={{ x: 0, y: rest * WHEEL_ROW }}
        contentContainerStyle={{ paddingVertical: PAD }}
        nestedScrollEnabled
      >
        {Array.from({ length: total }, (_, row) => {
          const item = items[row % n];
          return (
            <WheelRow
              key={`${Math.floor(row / n)}:${String(item.value)}`}
              index={row}
              label={item.label}
              a11y={`${label} ${item.a11y ?? item.label}`}
              selected={row === rest}
              hidden={Math.abs(row - rest) > 2}
              y={y}
              onPress={() => pick(row)}
              color={t.ink}
            />
          );
        })}
      </Reanimated.ScrollView>
    </View>
  );
}

/** The band behind the centre row of a set of wheels, drawn once across all
 *  columns so they read as one control. */
export function WheelBand(): React.ReactElement {
  const { t } = useTheme();
  return (
    <View
      pointerEvents="none"
      style={[styles.band, { backgroundColor: t.bgSunken, top: PAD }]}
    />
  );
}

const styles = StyleSheet.create({
  row: { height: WHEEL_ROW, alignItems: "center", justifyContent: "center" },
  rowText: {
    fontFamily: fonts.uiMedium,
    fontSize: 20,
    fontVariant: ["tabular-nums"],
  },
  band: {
    position: "absolute",
    left: 0,
    right: 0,
    height: WHEEL_ROW,
    borderRadius: 9,
  },
});
