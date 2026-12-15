import React, { useEffect } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router, type ErrorBoundaryProps } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { fonts } from "../lib/theme";
import { useTheme } from "../lib/useTheme";

/**
 * An Expo Router ErrorBoundary for one screen: a render bug there costs
 * only that screen, which says so and offers Back and Try again, instead of
 * blanking the whole app. Export it from a route file as
 * `export const ErrorBoundary = routeErrorBoundary("Couldn’t show this event")`.
 * `back` is false where there is nothing behind the screen to go to.
 */
export function routeErrorBoundary(
  title: string,
  {
    back = true,
    fallback = "/",
    body = "Something went wrong drawing this screen. The rest of the app still works.",
  }: { back?: boolean; fallback?: "/" | "/calendar"; body?: string } = {},
): (props: ErrorBoundaryProps) => React.ReactElement {
  function RouteError({ error, retry }: ErrorBoundaryProps): React.ReactElement {
    const { t } = useTheme();
    useEffect(() => {
      console.error(`[route] ${title}:`, error);
    }, [error]);
    return (
      <SafeAreaView style={[styles.safe, { backgroundColor: t.bg }]} edges={["top", "bottom"]}>
        {back ? (
          <View style={styles.header}>
            <Pressable
              onPress={() => (router.canGoBack() ? router.back() : router.replace(fallback))}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Back"
              style={styles.headerButton}
            >
              <Ionicons name="chevron-back" size={23} color={t.inkMuted} />
            </Pressable>
          </View>
        ) : null}
        <View style={styles.body}>
          <Ionicons name="alert-circle-outline" size={34} color={t.inkFaint} />
          <Text style={[styles.title, { color: t.ink }]}>{title}</Text>
          <Text style={[styles.text, { color: t.inkMuted }]}>{body}</Text>
          <View style={styles.buttons}>
            {back ? (
              <Pressable
                onPress={() => (router.canGoBack() ? router.back() : router.replace(fallback))}
                accessibilityRole="button"
                accessibilityLabel="Go back"
                style={({ pressed }) => [
                  styles.button,
                  { borderColor: t.ruleStrong, backgroundColor: pressed ? t.bgHover : t.bgRaised },
                ]}
              >
                <Text style={[styles.buttonText, { color: t.ink }]}>Back</Text>
              </Pressable>
            ) : null}
            <Pressable
              onPress={() => void retry()}
              accessibilityRole="button"
              accessibilityLabel="Try again"
              style={({ pressed }) => [
                styles.button,
                { borderColor: t.ruleStrong, backgroundColor: pressed ? t.bgHover : t.bgRaised },
              ]}
            >
              <Text style={[styles.buttonText, { color: t.ink }]}>Try again</Text>
            </Pressable>
          </View>
        </View>
      </SafeAreaView>
    );
  }
  return RouteError;
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  header: { flexDirection: "row", alignItems: "center", paddingHorizontal: 10, height: 46 },
  headerButton: { minWidth: 38, height: 38, alignItems: "center", justifyContent: "center" },
  body: { alignItems: "center", paddingTop: 90, paddingHorizontal: 40, gap: 8 },
  title: { fontFamily: fonts.readSemiBold, fontSize: 20, marginTop: 6, textAlign: "center" },
  text: { fontFamily: fonts.ui, fontSize: 14, textAlign: "center", lineHeight: 20 },
  buttons: { flexDirection: "row", gap: 10, marginTop: 14 },
  button: {
    height: 36,
    paddingHorizontal: 18,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  buttonText: { fontFamily: fonts.uiMedium, fontSize: 14 },
});
