import { useEffect } from "react";
import { Appearance, useColorScheme } from "react-native";
import { mailStore } from "@mail/shared/src/store/mailStore";
import { dark, light, type Theme } from "./theme";

/** The appearance the person chose: follow the phone, or always light or
 *  dark. Stored in the same synced `theme` client pref the web app writes;
 *  anything other than "light" or "dark" (including no choice yet) follows
 *  the phone. */
export type ThemePreference = "system" | "light" | "dark";

export function themePreference(value: unknown): ThemePreference {
  return value === "light" || value === "dark" ? value : "system";
}

/** Whether this app binary lets iOS switch it between light and dark.
 *  UIUserInterfaceStyle in Info.plist is a native build input that an
 *  over-the-air update cannot change, and binaries built while it was Light
 *  are locked to light: useColorScheme() never reports dark there. The
 *  binary's own config (embedded by expo-constants at build time, unlike
 *  Constants.expoConfig, which follows the running update) says which kind
 *  this is. */
export const followsSystemAppearance: boolean = (() => {
  const native = (globalThis as any).expo?.modules?.ExponentConstants;
  let config = native?.manifest;
  if (typeof config === "string") {
    try {
      config = JSON.parse(config);
    } catch {
      config = null;
    }
  }
  if (!config || typeof config !== "object") return true;
  const style = config.ios?.userInterfaceStyle ?? config.userInterfaceStyle ?? "light";
  return style !== "light" && style !== "dark";
})();

/** The stored appearance choice, live. On a binary that cannot follow the
 *  phone, "system" reads as light, which is what iOS shows there anyway. */
export function useThemePreference(): ThemePreference {
  return (mailStore as any)((s: any) => {
    const choice = themePreference(s.clientState?.theme);
    return choice === "system" && !followsSystemAppearance ? "light" : choice;
  }) as ThemePreference;
}

export function useTheme(): { t: Theme; mode: "light" | "dark" } {
  const preference = useThemePreference();
  const system = useColorScheme();
  const mode = preference === "system" ? (system === "dark" ? "dark" : "light") : preference;
  return { t: mode === "dark" ? dark : light, mode };
}

/** Keep the native chrome (alerts, action sheets, the keyboard, sheet
 *  backdrops) on the chosen appearance. Mount once at the root. */
export function useNativeAppearance(): void {
  const preference = useThemePreference();
  useEffect(() => {
    Appearance.setColorScheme(preference === "system" ? null : preference);
  }, [preference]);
}
