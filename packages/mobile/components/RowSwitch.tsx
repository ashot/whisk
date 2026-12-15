import React from "react";
import { Switch, View } from "react-native";
import type { Theme } from "../lib/theme";

/**
 * The switch drawn at the end of a toggle row. The row's Pressable owns the
 * toggle and the accessibility role; this switch only shows the value. It
 * takes no touches of its own: a tap on a live Switch flipped the value, and
 * the row's onPress then flipped it straight back.
 */
export function RowSwitch({ value, t }: { value: boolean; t: Theme }): React.ReactElement {
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Switch value={value} trackColor={{ true: t.accent, false: t.ruleStrong }} thumbColor="#FFFFFF" />
    </View>
  );
}
