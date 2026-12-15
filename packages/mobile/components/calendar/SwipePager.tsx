import React, { useLayoutEffect, useRef, useState } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import * as Haptics from "expo-haptics";

// A horizontal swipe between neighbouring pages (days, weeks, months) whose
// content the parent renders for `pageKey`. The finger drags the page; a
// flick or a drag past a quarter of the width commits, the old page leaves
// on that side and the new one comes in from the other. A key change that
// did not come from a swipe (Today, a tapped day) slides in a short way
// from the side it lies on. Vertical scrolls inside keep working: the pan
// only takes over once the finger has clearly moved sideways.

const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);

export function SwipePager({
  pageKey,
  canPrev,
  canNext,
  onPrev,
  onNext,
  style,
  children,
}: {
  /** Identifies the page shown; ordered so a larger key lies to the right. */
  pageKey: string;
  canPrev: boolean;
  canNext: boolean;
  onPrev: () => void;
  onNext: () => void;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}): React.ReactElement {
  const reduced = useReducedMotion();
  const [width, setWidth] = useState(0);
  const x = useSharedValue(0);
  const opacity = useSharedValue(1);
  const swiped = useRef(false);
  const lastKey = useRef(pageKey);

  const commit = (dir: 1 | -1) => {
    swiped.current = true;
    void Haptics.selectionAsync();
    if (dir > 0) onNext();
    else onPrev();
  };

  // A new page: from the far side after a swipe (the old page is already
  // off screen, so the swap never shows), else a short slide and fade.
  useLayoutEffect(() => {
    if (lastKey.current === pageKey) return;
    const dir = pageKey > lastKey.current ? 1 : -1;
    lastKey.current = pageKey;
    const fromSwipe = swiped.current;
    swiped.current = false;
    if (reduced || !width) {
      x.set(0);
      opacity.set(1);
      return;
    }
    if (fromSwipe) {
      x.set(dir * width);
      x.set(withTiming(0, { duration: 260, easing: EASE_OUT }));
    } else {
      x.set(dir * 36);
      opacity.set(0);
      x.set(withTiming(0, { duration: 220, easing: EASE_OUT }));
      opacity.set(withTiming(1, { duration: 180, easing: EASE_OUT }));
    }
  }, [pageKey, reduced, width]);

  // The pager starts at the screen's left edge, so it leaves the first 24pt
  // to the stack's back swipe.
  const pan = Gesture.Pan()
    .hitSlop({ left: -24 })
    .activeOffsetX([-14, 14])
    .failOffsetY([-12, 12])
    .onUpdate((e) => {
      const blocked = (e.translationX < 0 && !canNext) || (e.translationX > 0 && !canPrev);
      // Rubber band at the ends of the range.
      x.set(blocked ? e.translationX * 0.18 : e.translationX);
    })
    .onEnd((e) => {
      const dir: 1 | -1 = e.translationX < 0 ? 1 : -1;
      const allowed = dir > 0 ? canNext : canPrev;
      const far = Math.abs(e.translationX) > width * 0.25;
      const flick = Math.abs(e.velocityX) > 500 && Math.sign(e.velocityX) === -dir;
      if (allowed && width && (far || flick) && !reduced) {
        x.set(
          withTiming(-dir * width, { duration: 160, easing: EASE_OUT }, (done) => {
            if (done) scheduleOnRN(commit, dir);
          }),
        );
      } else if (allowed && (far || flick)) {
        x.set(0);
        scheduleOnRN(commit, dir);
      } else {
        x.set(withSpring(0, { duration: 400, dampingRatio: 0.8, velocity: e.velocityX }));
      }
    });

  const animated = useAnimatedStyle(() => ({
    opacity: opacity.get(),
    transform: [{ translateX: x.get() }],
  }));

  return (
    <View
      style={[styles.clip, style]}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
    >
      <GestureDetector gesture={pan}>
        <Animated.View style={[styles.fill, animated]}>{children}</Animated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  clip: { overflow: "hidden" },
  fill: { flex: 1 },
});
