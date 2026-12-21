import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router, useNavigation } from "expo-router";
import { usePreventRemove } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { mailStore, newEventClientId } from "@mail/shared/src/store/mailStore";
import { unsavedEvent } from "@mail/shared/src/lib/calendarLayout";
import type { Calendar, CalendarEvent } from "@mail/shared/src/lib/calendarTypes";
import type { Address } from "@mail/shared/src/store/types";
import {
  calendarKey,
  localDateTime,
  localDayKey,
  localDayStart,
  meetingProvider,
} from "@mail/shared/src/lib/calendar";
import {
  eventFormSubmission,
  eventFormValues,
  formLength,
  moveFormStart,
  setFormAllDay,
  type EventFormState,
} from "@mail/shared/src/lib/calendarForm";
import { fonts } from "../../lib/theme";
import { RowSwitch } from "../RowSwitch";
import { useTheme } from "../../lib/useTheme";
import { AddressField } from "../AddressField";
import { CalendarDot, calendarColor, formatTime } from "./primitives";
import {
  CalendarList,
  DurationPresets,
  FormCard,
  FormRow,
  FormRule,
  PickerTray,
  ValueChip,
} from "./EventFormParts";
import { DatePicker } from "./pickers/DatePicker";
import { TimePicker } from "./pickers/TimePicker";
import { landCalendarOn, revealCalendar } from "./EventFormLanding";
import { durationLabel, endAfter, endsBeforeStart, formMinutes } from "./pickers/timeParts";
import { moveRepeatDays, repeatLabel } from "@mail/shared/src/lib/calendarRepeat";
import type { SeriesScope } from "@mail/shared/src/lib/seriesPlan";
import { RepeatPicker } from "./RepeatPicker";

type Open = "startDay" | "startTime" | "endDay" | "endTime" | "calendar" | "repeat" | null;

const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" });
const dayYearFormat = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  month: "short",
  day: "numeric",
  year: "numeric",
});
const DEVICE_ZONE = (() => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone ?? "";
  } catch {
    return "";
  }
})();

/** "New York" for "America/New_York". */
function zoneCity(zone: string): string {
  return (zone.split("/").pop() ?? zone).replace(/_/g, " ");
}

/** "Wed, Dec 18", with the year when it is not this year. */
function dayLabel(day: string): string {
  const stamp = localDayStart(day);
  if (!Number.isFinite(stamp)) return day;
  return (day.slice(0, 4) === localDayKey().slice(0, 4) ? dayFormat : dayYearFormat).format(stamp);
}

/** "9:30 AM" for a form time on a day (falls back to "HH:MM" across a clock
 *  change gap, where that local time does not exist). */
function timeLabel(day: string, time: string): string {
  const stamp = localDateTime(day, time);
  return Number.isFinite(stamp) ? formatTime(stamp) : time;
}

/** "1 day", "3 days": an all-day form's span, its last day included. */
function daysLabel(form: EventFormState): string | null {
  const extra = formLength(form);
  if (!Number.isFinite(extra) || extra < 0) return null;
  return extra === 0 ? "1 day" : `${extra + 1} days`;
}

/** The guests an existing event already has, as chips (names kept). */
function initialGuests(event?: CalendarEvent): Address[] {
  return (event?.attendees ?? [])
    .filter((guest) => !guest.self && !guest.organizer)
    .map((guest) => (guest.name ? { name: guest.name, email: guest.email } : { email: guest.email }));
}

/** The event composer, new or edit. Every value lives in this form until
 *  Save; Save writes through the store (shown at once, queued for Google)
 *  and closes. Leaving with changes asks first, swipe-down included. */
export function EventForm({
  event,
  start,
  end,
  allDay,
  calendars,
  accountEmails,
  demoAccounts,
}: {
  event?: CalendarEvent;
  start: number;
  end: number;
  /** Open a new event as all day. */
  allDay?: boolean;
  /** Writable calendars on connected accounts, the default first. */
  calendars: Calendar[];
  /** account_id → email, for telling calendars apart across accounts. */
  accountEmails: Record<string, string>;
  /** Accounts on the demo provider, where nothing reaches Google. */
  demoAccounts: Set<string>;
}): React.ReactElement {
  const { t } = useTheme();
  const navigation = useNavigation();
  const [initial] = useState<EventFormState>(() => {
    const values = eventFormValues(start, end, event, calendars);
    return !event && allDay ? { ...values, allDay: true } : values;
  });
  const [form, setForm] = useState(initial);
  const [guests, setGuests] = useState<Address[]>(() => initialGuests(event));
  const [open, setOpen] = useState<Open>(null);
  const [error, setError] = useState("");
  const [leaving, setLeaving] = useState(false);
  const clientId = useRef(newEventClientId());
  const scroll = useRef<ScrollView>(null);
  const titleInput = useRef<TextInput>(null);
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);

  // The last complete length, so moving the start through an end-before-start
  // moment still carries the end along (web's composer does the same).
  const lastLength = useRef(formLength(initial));
  const lengthMode = useRef(initial.allDay);
  const currentLength = formLength(form);
  if (
    lengthMode.current !== form.allDay ||
    (Number.isFinite(currentLength) && currentLength >= (form.allDay ? 0 : 1))
  ) {
    lastLength.current = currentLength;
    lengthMode.current = form.allDay;
  }

  const set = (patch: Partial<EventFormState>) => {
    setForm((current) => ({ ...current, ...patch }));
    setError("");
  };
  const moveStart = (next: { startDay: string; startTime?: string }) => {
    setForm((current) => ({
      ...moveFormStart(current, next, lastLength.current),
      repeat: moveRepeatDays(current.repeat, current.startDay, next.startDay),
    }));
    setError("");
  };
  const setAllDay = (on: boolean) => {
    void Haptics.selectionAsync();
    // Off puts the event on its first day at a timed slot; the length
    // chips then read that slot (the mode change resets lastLength).
    setForm((current) => setFormAllDay(current, on));
    setError("");
    if (on && (open === "startTime" || open === "endTime")) setOpen(null);
  };
  const toggle = (which: Exclude<Open, null>) => {
    Keyboard.dismiss();
    setOpen((current) => (current === which ? null : which));
  };

  // Leaving with unsaved changes asks first; the native swipe-down is held
  // back too. Saving sets `leaving` so the close goes straight through.
  usePreventRemove(dirty && !leaving, ({ data }) => {
    Keyboard.dismiss();
    Alert.alert(event ? "Discard your changes?" : "Discard this event?", undefined, [
      { text: "Keep editing", style: "cancel" },
      {
        text: "Discard",
        style: "destructive",
        onPress: () => navigation.dispatch(data.action),
      },
    ]);
  });
  const moved = useRef<string | null>(null);
  useEffect(() => {
    if (!leaving) return;
    router.back();
    // A refused create re-sent under a new client id: the detail screen
    // beneath follows it.
    if (moved.current) router.setParams({ id: moved.current });
  }, [leaving]);

  // A new event starts in its title with the keyboard up. autoFocus alone
  // fires while the sheet is still sliding in and iOS can drop it, so focus
  // again once the open transition ends (or shortly after, if no transition
  // event arrives).
  useEffect(() => {
    if (event) return;
    const focus = () => titleInput.current?.focus();
    const timer = setTimeout(focus, 650);
    const off = (navigation as any).addListener?.("transitionEnd", (e: any) => {
      if (e?.data?.closing) return;
      clearTimeout(timer);
      focus();
    });
    return () => {
      clearTimeout(timer);
      off?.();
    };
  }, []);

  const calendar = calendars.find((row) => calendarKey(row.account_id, row.google_id) === form.calendar);
  const multiAccount = new Set(calendars.map((row) => row.account_id)).size > 1;
  const minutes = form.allDay ? null : formMinutes(form);
  const struck = endsBeforeStart(form);
  const provider = meetingProvider(form.location.match(/https?:\/\/\S+/i)?.[0].toLowerCase());
  const demo = calendar ? demoAccounts.has(calendar.account_id) : false;
  // Times are entered in the phone's zone. Say so only when the calendar
  // keeps another one, where it would otherwise surprise.
  const zoneNote =
    !form.allDay && DEVICE_ZONE && calendar?.time_zone && calendar.time_zone !== DEVICE_ZONE
      ? `${calendar.summary} uses ${zoneCity(calendar.time_zone)} time`
      : null;
  const canSave = !!calendar && form.title.trim().length > 0 && (!event || dirty);

  const save = (scope?: SeriesScope) => {
    Keyboard.dismiss();
    const result = eventFormSubmission(form, initial, calendars, event);
    if (!result.ok) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      setError(result.error);
      scroll.current?.scrollTo({ y: 0, animated: true });
      return;
    }
    // A repeating event asks which events the change covers, as Google
    // Calendar does. A new rule changes the series from here on, or all.
    const changed = Object.keys(result.patch).length > 0 || result.recurrence !== undefined;
    if (event?.recurring_event_id && changed && !scope) {
      const ruleChanged = result.recurrence !== undefined;
      Alert.alert("Save changes to which events?", ruleChanged ? "A new repeat rule changes the series from this event on, or all of it." : undefined, [
        ...(ruleChanged ? [] : [{ text: "This event", onPress: () => save("one") }]),
        { text: "This and following events", onPress: () => save("following") },
        { text: "All events", onPress: () => save("all") },
        { text: "Cancel", style: "cancel" as const },
      ]);
      return;
    }
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    // Shown at once and queued for Google through the outbox; the store
    // posts the toast and marks the event if Google refuses it.
    const store = mailStore.getState();
    const target = event && {
      account_id: event.account_id,
      calendar_google_id: event.calendar_google_id,
      google_id: event.google_id,
    };
    if (event && unsavedEvent(event)) {
      // Google refused to create it, so there is no row to update: the edit
      // goes out as the create.
      const id = store.resendLocalEvent(event._id, result.patch);
      if (id && id !== event._id) moved.current = id;
    } else if (target && scope && scope !== "one") {
      store.updateEvent({
        ...target,
        patch: { ...result.patch, ...(result.recurrence !== undefined ? { recurrence: result.recurrence } : {}) },
        scope,
        client_id: clientId.current,
        time_zone: DEVICE_ZONE || undefined,
      });
    } else if (target && result.recurrence) {
      // A one-off event starts repeating.
      store.updateEvent({ ...target, patch: { ...result.patch, recurrence: result.recurrence }, client_id: clientId.current, time_zone: DEVICE_ZONE || undefined });
    } else if (target) {
      if (Object.keys(result.patch).length) store.updateEvent({ ...target, patch: result.patch });
    } else store.createEvent({ ...result.payload, client_id: clientId.current });
    // A new event on a hidden calendar would save and then not be there, so
    // its calendar comes back into view.
    const saved = event ?? result.payload;
    revealCalendar(saved.account_id, saved.calendar_google_id);
    // The calendar moves to the event's day when it is next in view, so the
    // save shows where it landed.
    landCalendarOn(form.startDay, form.allDay ? null : form.startTime);
    setLeaving(true);
  };

  const guestNote = demo
    ? "Demo account. No invitations are sent."
    : guests.length
      ? event
        ? "Google Calendar emails guests about the change."
        : "Google Calendar emails each guest an invitation."
      : null;

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: t.bg }]} edges={["top", "bottom"]}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <View style={[styles.header, { borderBottomColor: t.rule }]}>
          <Pressable
            hitSlop={12}
            onPress={() => router.back()}
            accessibilityRole="button"
            accessibilityLabel="Close"
          >
            <Ionicons name="chevron-down" size={22} color={t.inkMuted} />
          </Pressable>
          <Text style={[styles.title, { color: t.ink }]} accessibilityRole="header">
            {event ? "Edit event" : "New event"}
          </Text>
          <Pressable
            hitSlop={8}
            disabled={!canSave}
            onPress={() => save()}
            accessibilityRole="button"
            accessibilityLabel={event ? "Save changes" : "Add event"}
            accessibilityState={{ disabled: !canSave }}
            style={({ pressed }) => [
              styles.save,
              { backgroundColor: canSave ? t.accent : t.bgSunken },
              pressed && { transform: [{ scale: 0.97 }] },
            ]}
          >
            <Text style={[styles.saveText, { color: canSave ? t.accentInk : t.inkFaint }]}>
              {event ? "Save" : "Add"}
            </Text>
          </Pressable>
        </View>

        {error ? (
          <View
            style={[styles.error, { backgroundColor: t.bgSunken, borderColor: t.danger }]}
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
          >
            <Ionicons name="alert-circle" size={16} color={t.danger} />
            <Text style={[styles.errorText, { color: t.ink }]}>{error}</Text>
          </View>
        ) : null}

        <ScrollView
          ref={scroll}
          style={{ flex: 1 }}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
        >
          <TextInput
            ref={titleInput}
            value={form.title}
            onChangeText={(title) => set({ title })}
            onFocus={() => setOpen(null)}
            placeholder="What’s happening?"
            placeholderTextColor={t.inkFaint}
            autoFocus={!event}
            maxLength={500}
            returnKeyType="done"
            submitBehavior="blurAndSubmit"
            accessibilityLabel="Event title"
            style={[styles.titleInput, { color: t.ink }]}
          />

          <FormCard>
            <Pressable
              onPress={() => setAllDay(!form.allDay)}
              accessibilityRole="switch"
              accessibilityLabel="All day"
              accessibilityState={{ checked: form.allDay }}
            >
              <FormRow label="All day" icon="sunny-outline">
                <RowSwitch value={form.allDay} t={t} />
              </FormRow>
            </Pressable>
            <FormRule />
            <FormRow label="Starts" icon="time-outline">
              <ValueChip
                text={dayLabel(form.startDay)}
                open={open === "startDay"}
                onPress={() => toggle("startDay")}
                accessibilityLabel="Start date"
              />
              {!form.allDay && (
                <ValueChip
                  text={timeLabel(form.startDay, form.startTime)}
                  open={open === "startTime"}
                  onPress={() => toggle("startTime")}
                  accessibilityLabel="Start time"
                />
              )}
            </FormRow>
            {open === "startDay" && (
              <PickerTray>
                <DatePicker
                  value={form.startDay}
                  label="Start date"
                  onChange={(startDay) => moveStart({ startDay })}
                />
              </PickerTray>
            )}
            {open === "startTime" && !form.allDay && (
              <PickerTray>
                <TimePicker
                  value={form.startTime}
                  label="Start"
                  onChange={(startTime) => moveStart({ startDay: form.startDay, startTime })}
                />
              </PickerTray>
            )}
            <FormRule />
            <FormRow
              label={form.allDay ? "Last day" : "Ends"}
              note={
                form.allDay
                  ? daysLabel(form)
                  : minutes !== null && minutes > 0
                    ? durationLabel(minutes)
                    : null
              }
              icon="flag-outline"
            >
              <ValueChip
                text={dayLabel(form.endDay)}
                open={open === "endDay"}
                struck={struck && (form.allDay || form.endDay < form.startDay)}
                onPress={() => toggle("endDay")}
                accessibilityLabel="End date"
              />
              {!form.allDay && (
                <ValueChip
                  text={timeLabel(form.endDay, form.endTime)}
                  open={open === "endTime"}
                  struck={struck}
                  onPress={() => toggle("endTime")}
                  accessibilityLabel="End time"
                />
              )}
            </FormRow>
            {open === "endDay" && (
              <PickerTray>
                <DatePicker
                  value={form.endDay}
                  label="End date"
                  min={form.startDay}
                  rangeFrom={form.startDay}
                  onChange={(endDay) => set({ endDay })}
                />
              </PickerTray>
            )}
            {open === "endTime" && !form.allDay && (
              <PickerTray>
                <TimePicker value={form.endTime} label="End" onChange={(endTime) => set({ endTime })} />
              </PickerTray>
            )}
            {!form.allDay && (
              <DurationPresets
                minutes={minutes}
                onPick={(length) => {
                  const next = endAfter(form, length);
                  if (next) set(next);
                }}
              />
            )}
            {zoneNote && (
              <>
                <FormRule />
                <FormRow label="Time zone" note={zoneNote} icon="globe-outline">
                  <Text style={[styles.zoneValue, { color: t.inkMuted }]}>{zoneCity(DEVICE_ZONE)}</Text>
                </FormRow>
              </>
            )}
            <FormRule />
            <FormRow label="Repeat" icon="repeat-outline">
              <ValueChip
                text={repeatLabel(form.repeat, form.startDay)}
                open={open === "repeat"}
                onPress={() => toggle("repeat")}
                accessibilityLabel="Repeat"
              />
            </FormRow>
            {open === "repeat" && (
              <PickerTray>
                <RepeatPicker repeat={form.repeat} startDay={form.startDay} onChange={(repeat) => set({ repeat })} />
              </PickerTray>
            )}
          </FormCard>

          <FormCard>
            {event ? (
              <FormRow label={calendar?.summary ?? "Calendar"} note={multiAccount && calendar ? accountEmails[calendar.account_id] : null}>
                <CalendarDot color={calendarColor(calendar, t)} size={10} />
              </FormRow>
            ) : (
              <Pressable
                onPress={() => toggle("calendar")}
                disabled={calendars.length < 2}
                accessibilityRole="button"
                accessibilityLabel="Calendar"
                accessibilityValue={{ text: calendar?.summary ?? "None" }}
                accessibilityState={{ expanded: open === "calendar" }}
              >
                <FormRow
                  label={calendar?.summary ?? "No calendar"}
                  note={multiAccount && calendar ? accountEmails[calendar.account_id] : null}
                >
                  <CalendarDot color={calendarColor(calendar, t)} size={10} />
                  {calendars.length > 1 && (
                    <Ionicons
                      name={open === "calendar" ? "chevron-up" : "chevron-down"}
                      size={16}
                      color={t.inkFaint}
                    />
                  )}
                </FormRow>
              </Pressable>
            )}
            {open === "calendar" && !event && (
              <PickerTray>
                <FormRule />
                <CalendarList
                  calendars={calendars}
                  value={form.calendar}
                  accountEmail={(row) => (multiAccount ? accountEmails[row.account_id] ?? null : null)}
                  onPick={(key) => {
                    set({ calendar: key });
                    setOpen(null);
                  }}
                />
              </PickerTray>
            )}
          </FormCard>

          <FormCard>
            <View style={styles.inputRow}>
              <Ionicons
                name="location-outline"
                size={17}
                color={t.inkFaint}
                style={styles.inputIcon}
                accessibilityElementsHidden
                importantForAccessibility="no"
              />
              <TextInput
                value={form.location}
                onChangeText={(location) => set({ location })}
                onFocus={() => setOpen(null)}
                placeholder="Location or meeting link"
                placeholderTextColor={t.inkFaint}
                maxLength={1000}
                autoCorrect={false}
                returnKeyType="done"
                accessibilityLabel="Location"
                style={[styles.input, { color: t.ink }]}
              />
              {provider && (
                <Text style={[styles.provider, { color: t.inkMuted }]} accessibilityLabel={`${provider} link`}>
                  {provider}
                </Text>
              )}
            </View>
          </FormCard>

          <FormCard>
            <AddressField
              label="Guests"
              value={guests}
              onChange={(next) => {
                setGuests(next);
                set({ guests: next.map((guest) => guest.email).join(", ") });
              }}
            />
            {guestNote && <Text style={[styles.guestNote, { color: t.inkFaint }]}>{guestNote}</Text>}
          </FormCard>

          <FormCard>
            <TextInput
              value={form.notes}
              onChangeText={(notes) => set({ notes })}
              onFocus={() => setOpen(null)}
              placeholder="Notes"
              placeholderTextColor={t.inkFaint}
              multiline
              maxLength={20000}
              accessibilityLabel="Notes"
              style={[styles.notes, { color: t.ink }]}
            />
          </FormCard>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  title: { flex: 1, fontFamily: fonts.uiSemiBold, fontSize: 16 },
  save: { borderRadius: 17, paddingHorizontal: 16, height: 34, justifyContent: "center" },
  saveText: { fontFamily: fonts.uiSemiBold, fontSize: 14.5 },
  error: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    marginHorizontal: 16,
    marginTop: 10,
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  errorText: { flex: 1, fontFamily: fonts.ui, fontSize: 13.5, lineHeight: 19 },
  content: { padding: 16, paddingBottom: 48, gap: 12 },
  titleInput: {
    fontFamily: fonts.readSemiBold,
    fontSize: 26,
    lineHeight: 32,
    paddingVertical: 6,
    paddingHorizontal: 2,
  },
  zoneValue: { fontFamily: fonts.ui, fontSize: 14.5 },
  inputRow: { flexDirection: "row", alignItems: "center", paddingHorizontal: 14, minHeight: 50, gap: 10 },
  inputIcon: { width: 20 },
  input: { flex: 1, fontFamily: fonts.ui, fontSize: 15, paddingVertical: 12 },
  provider: { fontFamily: fonts.mono, fontSize: 11 },
  guestNote: { fontFamily: fonts.ui, fontSize: 12, paddingHorizontal: 16, paddingVertical: 8 },
  notes: {
    fontFamily: fonts.ui,
    fontSize: 15,
    lineHeight: 21,
    minHeight: 110,
    paddingHorizontal: 14,
    paddingTop: 13,
    paddingBottom: 13,
    textAlignVertical: "top",
  },
});
