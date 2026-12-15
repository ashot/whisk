import React from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import * as Haptics from "expo-haptics";
import { mailStore } from "@mail/shared/src/store/mailStore";
import type { Account } from "@mail/shared/src/store/types";
import { calendarKey, calendarVisible } from "@mail/shared/src/lib/calendar";
import type { CalendarView } from "@mail/shared/src/lib/calendarLayout";
import { isCalendarWriteError } from "@mail/shared/src/lib/calendarTrouble";
import { connectGmail } from "../../lib/auth";
import { fonts } from "../../lib/theme";
import { useTheme } from "../../lib/useTheme";
import { CalendarAccountHead, CalendarToggleRow } from "./CalendarRows";

// Which calendars the views show, per account, as a page sheet over the
// calendar. Every toggle is a synced preference written locally first, so
// it holds offline and follows the person to the web. An account whose
// calendar is not connected, or not syncing, says so here with the fix.

export function CalendarFilter({
  open,
  onClose,
  view,
  accounts,
}: {
  open: boolean;
  onClose: () => void;
  view: CalendarView;
  accounts: Account[];
}): React.ReactElement {
  const { t } = useTheme();
  const st = () => mailStore.getState() as any;
  const setHidden = (keys: string[]) => {
    void Haptics.selectionAsync();
    st().setHiddenCalendars(keys);
  };
  const allKeys = view.calendars.map((c) => calendarKey(c.account_id, c.google_id));

  return (
    <Modal visible={open} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={[styles.sheet, { backgroundColor: t.bg }]} edges={["bottom"]}>
        <View style={[styles.head, { borderBottomColor: t.rule }]}>
          <Text style={[styles.title, { color: t.ink }]} accessibilityRole="header">
            Calendars
          </Text>
          <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel="Done">
            <Text style={[styles.done, { color: t.accent }]}>Done</Text>
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={styles.body}>
          {view.calendars.length > 1 ? (
            <View style={styles.bulk}>
              <BulkButton
                label="Show all"
                disabled={view.visible.length === view.calendars.length}
                onPress={() => setHidden([])}
              />
              <BulkButton label="Hide all" disabled={!view.visible.length} onPress={() => setHidden(allKeys)} />
            </View>
          ) : null}
          {accounts.map((account) => {
            const calendars = view.calendars.filter((c) => c.account_id === account._id);
            const connected = account.provider === "demo" || !!account.calendar_enabled;
            // Sync trouble and a refused change read apart (calendarTrouble).
            const problem =
              account.calendar_error &&
              account.calendar_error !== account.calendar_write_error &&
              !isCalendarWriteError(account.calendar_error)
                ? `Not syncing · ${account.calendar_error}`
                : account.calendar_write_error
                  ? `A change didn't reach Google · ${account.calendar_write_error}`
                  : null;
            return (
              <View key={account._id} style={styles.group}>
                <View style={[styles.card, { backgroundColor: t.bgRaised, borderColor: t.rule }]}>
                  <CalendarAccountHead
                    email={account.email}
                    shown={calendars.filter((c) => calendarVisible(c, view.preferences)).length}
                    total={connected ? calendars.length : 0}
                  />
                  {!connected ? (
                    <View style={styles.row}>
                      <Text style={[styles.note, { color: t.inkMuted, flex: 1 }]}>Calendar not connected</Text>
                      <Pressable
                        onPress={() => void connectGmail(account.email)}
                        accessibilityRole="button"
                        accessibilityLabel={`Connect calendar for ${account.email}`}
                        style={({ pressed }) => [
                          styles.pill,
                          { backgroundColor: t.accent, transform: [{ scale: pressed ? 0.96 : 1 }] },
                        ]}
                      >
                        <Text style={[styles.pillText, { color: t.accentInk }]}>Connect</Text>
                      </Pressable>
                    </View>
                  ) : null}
                  {connected && problem ? (
                    <View style={[styles.row, styles.divided, { borderBottomColor: t.rule }]}>
                      <Text style={[styles.note, { color: t.danger, flex: 1 }]} numberOfLines={3}>
                        {problem}
                      </Text>
                      <Pressable
                        onPress={() => st().retryCalendarWrites({ account_id: account._id })}
                        accessibilityRole="button"
                        accessibilityLabel={`Retry calendar sync for ${account.email}`}
                        style={({ pressed }) => [
                          styles.pill,
                          { borderColor: t.ruleStrong, borderWidth: 1, transform: [{ scale: pressed ? 0.96 : 1 }] },
                        ]}
                      >
                        <Text style={[styles.pillText, { color: t.ink }]}>Retry</Text>
                      </Pressable>
                    </View>
                  ) : null}
                  {connected && !calendars.length ? (
                    <View style={styles.row}>
                      <Text style={[styles.note, { color: t.inkFaint }]}>No calendars yet</Text>
                    </View>
                  ) : null}
                  {calendars.map((calendar, i) => (
                    <CalendarToggleRow
                      key={calendar._id}
                      calendar={calendar}
                      shown={calendarVisible(calendar, view.preferences)}
                      last={i === calendars.length - 1}
                    />
                  ))}
                </View>
              </View>
            );
          })}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

function BulkButton({
  label,
  disabled,
  onPress,
}: {
  label: string;
  disabled: boolean;
  onPress: () => void;
}): React.ReactElement {
  const { t } = useTheme();
  return (
    <Pressable
      disabled={disabled}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      style={({ pressed }) => [
        styles.bulkButton,
        { borderColor: t.rule, opacity: disabled ? 0.4 : 1, backgroundColor: pressed ? t.bgHover : "transparent" },
      ]}
    >
      <Text style={[styles.bulkText, { color: t.inkMuted }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1 },
  head: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  title: { fontFamily: fonts.uiSemiBold, fontSize: 20 },
  done: { fontFamily: fonts.uiSemiBold, fontSize: 16 },
  body: { paddingBottom: 40 },
  bulk: { flexDirection: "row", gap: 8, paddingHorizontal: 16, paddingTop: 14 },
  bulkButton: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 14, borderWidth: 1 },
  bulkText: { fontFamily: fonts.uiMedium, fontSize: 12.5 },
  group: { paddingTop: 14 },
  card: { marginHorizontal: 14, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, overflow: "hidden" },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 14, minHeight: 48, paddingVertical: 8 },
  divided: { borderBottomWidth: StyleSheet.hairlineWidth },
  note: { fontFamily: fonts.ui, fontSize: 13.5 },
  pill: { paddingHorizontal: 14, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center" },
  pillText: { fontFamily: fonts.uiSemiBold, fontSize: 13 },
});
