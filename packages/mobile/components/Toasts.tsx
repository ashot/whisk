import React, { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { FullWindowOverlay } from "react-native-screens";
import Reanimated, { FadeInDown, FadeOutDown } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useFocusEffect } from "expo-router";
import { mailStore } from "@mail/shared/src/store/mailStore";
import { fonts } from "../lib/theme";
import { useTheme } from "../lib/useTheme";
import { openEventScreen } from "../lib/openEvent";

// The store's toast queue, rendered natively. Undo toasts get their action
// button; everything else auto-expires. On iOS they sit in a full-window
// overlay, so a toast posted from a modal (settings, an event form) shows
// above it instead of under it.

const OVERLAY = Platform.OS === "ios";

// How far above the bottom of the window toasts sit. Most screens have
// nothing floating at the bottom, so toasts sit just above the home
// indicator. A screen with a floating button (the inbox's compose button)
// raises them while it is focused. Screen layout only, never persisted.
let inset: number | null = null;
const listeners = new Set<() => void>();
function setInset(next: number | null): void {
  inset = next;
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Lift toasts to `bottom` points above the window's bottom edge while the
 *  calling screen is focused. */
export function useToastInset(bottom: number): void {
  useFocusEffect(
    useCallback(() => {
      setInset(bottom);
      return () => {
        if (inset === bottom) setInset(null);
      };
    }, [bottom]),
  );
}

export function Toasts(): React.ReactElement | null {
  const { t } = useTheme();
  const safe = useSafeAreaInsets();
  const raised = useSyncExternalStore(subscribe, () => inset);
  const bottom = raised ?? safe.bottom + 16;
  const toasts = (mailStore as any)((s: any) => s.toasts) as Array<{
    id: number;
    text: string;
    kind: "info" | "undo" | "error";
    expiresAt: number;
    eventId?: string;
  }>;

  // A timer can fire before Date.now() reaches the deadline. Then nothing is
  // dismissed and the queue does not change, so `tick` schedules the next
  // check instead of leaving the toast up for good.
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (toasts.length === 0) return;
    const next = Math.min(...toasts.map((x) => x.expiresAt)) - Date.now();
    const timer = setTimeout(() => {
      const st = mailStore.getState();
      const now = Date.now();
      const expired = st.toasts.filter((toast) => toast.expiresAt <= now);
      for (const toast of expired) st.dismissToast(toast.id);
      if (expired.length === 0) setTick((n) => n + 1);
    }, Math.max(next, 50));
    return () => clearTimeout(timer);
  }, [toasts, tick]);

  if (toasts.length === 0) return null;

  const stack = (
    <View pointerEvents="box-none" style={[styles.host, { bottom }]}>
      {toasts.slice(-2).map((toast) => (
        <Reanimated.View
          key={toast.id}
          entering={FadeInDown.duration(160)}
          // Reanimated's exit animation never finishes inside iOS's
          // full-window overlay and strands the toast on screen, so there
          // it leaves at once.
          exiting={OVERLAY ? undefined : FadeOutDown.duration(120)}
          style={[
            styles.toast,
            {
              backgroundColor: toast.kind === "error" ? t.danger : t.ink,
            },
          ]}
        >
          <Text style={[styles.text, { color: t.bgRaised }]}>{toast.text}</Text>
          {toast.kind === "undo" && (
            <Pressable
              onPress={() => mailStore.getState().undo()}
              hitSlop={10}
            >
              <Text style={[styles.undo, { color: t.star }]}>Undo</Text>
            </Pressable>
          )}
          {toast.eventId && toast.kind !== "undo" && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Open the event"
              onPress={() => {
                mailStore.getState().dismissToast(toast.id);
                openEventScreen(toast.eventId!);
              }}
              hitSlop={10}
            >
              <Text style={[styles.undo, { color: t.bgRaised, textDecorationLine: "underline" }]}>Open</Text>
            </Pressable>
          )}
        </Reanimated.View>
      ))}
    </View>
  );
  return OVERLAY ? <FullWindowOverlay>{stack}</FullWindowOverlay> : stack;
}

const styles = StyleSheet.create({
  host: {
    position: "absolute",
    left: 0,
    right: 0,
    paddingHorizontal: 16,
    alignItems: "center",
    gap: 8,
  },
  toast: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 22,
    shadowColor: "#000",
    shadowOpacity: 0.18,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
  text: { fontFamily: fonts.uiMedium, fontSize: 13.5 },
  undo: { fontFamily: fonts.uiSemiBold, fontSize: 13.5 },
});
