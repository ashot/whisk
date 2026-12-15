import React, { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import { mailStore } from "@mail/shared/src/store/mailStore";
import { calendarVisible } from "@mail/shared/src/lib/calendar";
import { meetingPreferences } from "@mail/shared/src/lib/meetingAlerts";
import { accountCalendarProblem } from "@mail/shared/src/lib/calendarTrouble";
import type { CalendarEvent } from "@mail/shared/src/lib/calendarTypes";
import { openEventScreen } from "../lib/openEvent";
import type { Calendar } from "@mail/shared/src/lib/calendarTypes";
import type { Account } from "@mail/shared/src/store/types";
import { connectGmail, refreshSync } from "../lib/auth";
import { fonts, type Theme } from "../lib/theme";
import { RowSwitch } from "./RowSwitch";
import { useCalendarView } from "./calendar/primitives";
import { CalendarAccountHead, CalendarToggleRow } from "./calendar/CalendarRows";

// Settings → Calendar: meeting reminders (the push the server sends this
// phone, and the desktop's alert) and which calendars show, per account.
// Both are client preferences: they change at once, offline too, and the
// server follows when it hears of them.

const LEAD_TIMES = [1, 5, 10, 15, 30, 60];
const leadLabel = (n: number) => (n >= 60 ? `${n / 60}h` : `${n}m`);

function AccountCalendars({
  account,
  calendars,
  hidden,
  t,
}: {
  account: Account;
  calendars: Calendar[];
  hidden: (c: Calendar) => boolean;
  t: Theme;
}): React.ReactElement {
  const [retrying, setRetrying] = useState(false);
  const connected = account.provider === "demo" || !!account.calendar_enabled;
  const st = () => mailStore.getState();
  const shown = calendars.filter((c) => !hidden(c)).length;
  // Trouble reads in words, never the server's raw error. A write Google
  // refused reads the way the event's own card says it, with the same way
  // out: Try again only when sending again can work, else discard the
  // change (or open the event to decide there).
  const failedEvent = (mailStore as any)((s: any) =>
    Object.values(s.events as Record<string, CalendarEvent>).find(
      (e) => e.account_id === account._id && !!e.write_error && !e.write_refused && !e.deleted,
    ),
  ) as CalendarEvent | undefined;
  const problem = connected ? accountCalendarProblem(account, failedEvent) : null;
  const failed = problem?.event;
  const failure = failed ? problem!.failure! : null;

  return (
    <View style={[styles.card, { backgroundColor: t.bgRaised, borderColor: problem?.urgent ? t.danger : t.rule }]}>
      <CalendarAccountHead email={account.email} shown={shown} total={connected ? calendars.length : 0} />

      {!connected ? (
        <View style={styles.cardBody}>
          <Text style={[styles.muted, { color: t.inkFaint }]}>Calendar not connected</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Connect calendar for ${account.email}`}
            onPress={() => void connectGmail(account.email)}
            style={({ pressed }) => [styles.smallBtn, { borderColor: t.ruleStrong, opacity: pressed ? 0.7 : 1 }]}
          >
            <Text style={[styles.smallBtnText, { color: t.ink }]}>Connect</Text>
          </Pressable>
        </View>
      ) : calendars.length === 0 ? (
        <View style={styles.cardBody}>
          <Text style={[styles.muted, { color: t.inkFaint }]}>No calendars synced yet</Text>
        </View>
      ) : (
        calendars.map((c, i) => (
          <CalendarToggleRow key={c._id} calendar={c} shown={!hidden(c)} last={i === calendars.length - 1} />
        ))
      )}

      {problem ? (
        <View style={[styles.cardBody, { borderTopColor: t.rule, borderTopWidth: StyleSheet.hairlineWidth }]}>
          <Text style={[styles.error, { color: problem.urgent ? t.danger : t.inkMuted }]} numberOfLines={4}>
            {problem.text}
          </Text>
          {failed && failure ? (
            <View style={{ gap: 6 }}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Open ${failed.summary || "the event"}`}
                onPress={() => openEventScreen(failed._id)}
                style={({ pressed }) => [styles.smallBtn, { borderColor: t.ruleStrong, opacity: pressed ? 0.7 : 1 }]}
              >
                <Text style={[styles.smallBtnText, { color: t.ink }]}>Open event</Text>
              </Pressable>
              {!failure.retryable && failure.what !== "create" ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Discard my change"
                  onPress={() =>
                    st().discardCalendarWrite({
                      account_id: failed.account_id,
                      calendar_google_id: failed.calendar_google_id,
                      google_id: failed.google_id,
                    })
                  }
                  style={({ pressed }) => [styles.smallBtn, { borderColor: t.ruleStrong, opacity: pressed ? 0.7 : 1 }]}
                >
                  <Text style={[styles.smallBtnText, { color: t.danger }]}>Discard change</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
          {!problem.retryable ? null : <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Retry calendar sync for ${account.email}`}
            disabled={retrying}
            onPress={async () => {
              setRetrying(true);
              st().retryCalendarWrites({ account_id: account._id });
              // The action posts its own toast.
              await refreshSync().catch(() => {});
              setRetrying(false);
            }}
            style={({ pressed }) => [
              styles.smallBtn,
              { borderColor: t.ruleStrong, opacity: pressed || retrying ? 0.7 : 1 },
            ]}
          >
            <Text style={[styles.smallBtnText, { color: t.ink }]}>{retrying ? "Retrying…" : "Try again"}</Text>
          </Pressable>}
        </View>
      ) : null}
    </View>
  );
}

export function CalendarSettings({ t, accounts }: { t: Theme; accounts: Account[] }): React.ReactElement | null {
  const view = useCalendarView();
  const meetings = meetingPreferences(view.preferences);
  const st = () => mailStore.getState();
  if (accounts.length === 0) return null;

  const hidden = (c: Calendar) => !calendarVisible(c, view.preferences);
  const setLead = (n: number) => {
    if (n === meetings.minutesBefore) return;
    void Haptics.selectionAsync();
    st().setMeetingAlerts({ minutesBefore: n });
  };

  return (
    <>
      <Text style={[styles.section, { color: t.inkFaint }]}>CALENDAR</Text>
      <View style={[styles.card, { backgroundColor: t.bgRaised, borderColor: t.rule }]}>
        {/* The whole row toggles, like the other switches here. */}
        <Pressable
          accessibilityRole="switch"
          accessibilityState={{ checked: meetings.enabled }}
          accessibilityLabel="Meeting reminders"
          onPress={() => st().setMeetingAlerts({ enabled: !meetings.enabled })}
          style={styles.switchRow}
        >
          <Text style={[styles.prefLabel, { color: t.ink }]}>Meeting reminders</Text>
          <RowSwitch value={meetings.enabled} t={t} />
        </Pressable>
        <View style={[styles.leadRow, { borderTopColor: t.rule, opacity: meetings.enabled ? 1 : 0.45 }]}>
          <Text style={[styles.leadLabel, { color: t.inkMuted }]}>Before start</Text>
          <View
            style={[styles.segment, { backgroundColor: t.bgSunken, borderColor: t.rule }]}
            accessibilityRole="radiogroup"
            accessibilityLabel="Reminder lead time"
          >
            {LEAD_TIMES.map((n) => {
              const on = n === meetings.minutesBefore;
              return (
                <Pressable
                  key={n}
                  disabled={!meetings.enabled}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on, disabled: !meetings.enabled }}
                  accessibilityLabel={`Remind ${n === 60 ? "1 hour" : `${n} minute${n === 1 ? "" : "s"}`} before`}
                  hitSlop={{ top: 8, bottom: 8 }}
                  onPress={() => setLead(n)}
                  style={[
                    styles.segmentItem,
                    on && [styles.segmentOn, { backgroundColor: t.bgRaised, borderColor: t.ruleStrong, shadowColor: t.ink }],
                  ]}
                >
                  <Text style={[styles.segmentText, { color: on ? t.ink : t.inkFaint }]}>{leadLabel(n)}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      </View>
      <Text style={[styles.hint, { color: t.inkFaint }]}>
        Timed events on shown calendars. All-day and declined events stay quiet.
      </Text>

      <Text style={[styles.section, { color: t.inkFaint }]}>SHOWN CALENDARS</Text>
      {accounts.map((a) => (
        <AccountCalendars
          key={a._id}
          account={a}
          calendars={view.calendars.filter((c) => c.account_id === a._id)}
          hidden={hidden}
          t={t}
        />
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  section: {
    fontFamily: fonts.mono,
    fontSize: 10.5,
    letterSpacing: 1.4,
    marginTop: 14,
    marginBottom: 2,
  },
  card: { borderWidth: 1, borderRadius: 10, overflow: "hidden" },
  cardBody: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  muted: { flex: 1, fontFamily: fonts.ui, fontSize: 13.5 },
  error: { flex: 1, fontFamily: fonts.ui, fontSize: 12.5, lineHeight: 17 },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  prefLabel: { fontFamily: fonts.ui, fontSize: 14.5 },
  leadRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  leadLabel: { fontFamily: fonts.ui, fontSize: 13.5 },
  segment: { flexDirection: "row", borderRadius: 8, borderWidth: 1, padding: 2 },
  segmentItem: {
    minWidth: 34,
    paddingHorizontal: 6,
    paddingVertical: 5,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: "transparent",
    alignItems: "center",
  },
  segmentOn: { shadowOpacity: 0.08, shadowRadius: 2, shadowOffset: { width: 0, height: 1 } },
  segmentText: { fontFamily: fonts.mono, fontSize: 11.5 },
  smallBtn: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 7 },
  smallBtnText: { fontFamily: fonts.uiMedium, fontSize: 13 },
  hint: { fontFamily: fonts.ui, fontSize: 12, lineHeight: 16, paddingHorizontal: 2 },
});
