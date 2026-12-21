import React, { useMemo, useState } from "react";
import {
  Alert,
  Linking,
  Platform,
  Pressable,
  Share,
  StyleSheet,
  Text,
  TurboModuleRegistry,
  View,
  type TurboModule,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { router } from "expo-router";
import * as Haptics from "expo-haptics";
import Reanimated, {
  interpolate,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
} from "react-native-reanimated";
import { mailStore } from "@mail/shared/src/store/mailStore";
import type { Account, Thread } from "@mail/shared/src/store/types";
import type { Calendar, CalendarEvent } from "@mail/shared/src/lib/calendarTypes";
import {
  editableEvent,
  eventJoinUrl,
  eventRelative,
  locationLabel,
  meetingProvider,
  safeCalendarUrl,
  writableCalendar,
} from "@mail/shared/src/lib/calendar";
import { unsavedEvent } from "@mail/shared/src/lib/calendarLayout";
import { describeRecurrence } from "@mail/shared/src/lib/recurrence";
import type { SeriesScope } from "@mail/shared/src/lib/seriesPlan";
import {
  calendarWriteFailure,
  calendarZoneLine,
  canRespondToEvent,
  eventHasGuests,
  eventThread,
  eventWhen,
  notesPlainText,
} from "@mail/shared/src/lib/eventDetail";
import { fonts, type Theme } from "../../lib/theme";
import { useTheme } from "../../lib/useTheme";
import { openThreadScreen } from "../../lib/openThread";
import {
  calendarColor,
  calendarTint,
  CalendarDot,
  isTentative,
  useEventWriteState,
  useNow,
} from "./primitives";
import { DetailRow, Glyph, GuestList, RsvpControl, WriteBanner } from "./EventDetailParts";
import { EventDetailNotes } from "./EventDetailNotes";

// One event, read from the local store. Every control writes through a store
// action (RSVP, delete, retry, discard), so it works offline and the row
// shows "Waiting to reach Google Calendar" until the server echoes it.

// React Native's own clipboard module, already in the binary, so copying
// needs no package added over the air. Reached through the module registry
// because the `react-native` export of it warns on every read.
const Clipboard = TurboModuleRegistry.get<TurboModule & { setString(content: string): void }>("Clipboard");
// Join is the main button from ten minutes before the start to the end.
const JOIN_SOON = 10 * 60_000;
// A countdown this close reads as urgent; further out it is plain text.
const URGENT = 2 * 60 * 60_000;

// ————— actions —————

function copy(text: string, what: string): void {
  try {
    if (!Clipboard) throw new Error("no clipboard");
    Clipboard.setString(text);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    mailStore.getState().pushToast(`${what} copied`);
  } catch {
    mailStore.getState().pushToast(`Couldn’t copy the ${what.toLowerCase()}`, "error");
  }
}

function mapsUrl(location: string): string {
  const query = encodeURIComponent(location);
  return Platform.OS === "ios" ? `http://maps.apple.com/?q=${query}` : `geo:0,0?q=${query}`;
}

function shareText(event: CalendarEvent, join: string | null): string {
  const when = eventWhen(event);
  const lines = [
    event.summary || "Untitled event",
    `${when.date}${when.date.endsWith("–") ? " " : ", "}${when.time}`,
    event.location?.trim() && event.location.trim() !== join ? event.location.trim() : null,
    join ? `Join: ${join}` : null,
    event.description ? `\n${notesPlainText(event.description)}` : null,
  ];
  return lines.filter(Boolean).join("\n");
}

function confirmDelete(event: CalendarEvent, account: Account | undefined, onConfirm: (scope: SeriesScope) => void): void {
  const unsaved = unsavedEvent(event);
  if (event.recurring_event_id && !unsaved) {
    // A repeating event: which events go, as Google Calendar asks.
    Alert.alert(
      "Delete a repeating event",
      account?.provider === "demo"
        ? "This is a demo event."
        : event.attendees.some((g) => !g.self)
          ? "Google Calendar will tell the guests."
          : "It’s removed from Google Calendar.",
      [
        { text: "This event", style: "destructive", onPress: () => onConfirm("one") },
        { text: "This and following events", style: "destructive", onPress: () => onConfirm("following") },
        { text: "All events", style: "destructive", onPress: () => onConfirm("all") },
        { text: "Cancel", style: "cancel" },
      ],
    );
    return;
  }
  const message = unsaved
    ? "It never reached Google Calendar, so only this phone has it."
    : account?.provider === "demo"
      ? "This demo event goes away."
      : event.recurring_event_id
        ? "Only this occurrence goes. The rest of the series stays, and Google Calendar tells the guests."
        : event.attendees.some((g) => !g.self)
          ? "Google Calendar will tell the guests it’s canceled."
          : "It’s removed from Google Calendar.";
  const title = unsaved ? "Discard this event?" : "Delete this event?";
  const action = unsaved ? "Discard event" : "Delete event";
  // An alert, not an action sheet: iOS shows a sheet as a popover that drops
  // its cancel button, leaving only the destructive one.
  Alert.alert(title, message, [
    { text: "Cancel", style: "cancel" },
    { text: action, style: "destructive", onPress: () => onConfirm("one") },
  ]);
}

// ————— the screen body —————

export function EventDetail({
  event,
  calendar,
  account,
  showInCalendar,
  onLeave,
}: {
  event: CalendarEvent;
  calendar: Calendar | undefined;
  account: Account | undefined;
  /** A row to the event's day in the calendar, for a screen opened from
   *  outside it (the inbox, a push, a link). `label` names the day. */
  showInCalendar?: { label: string; onPress: () => void };
  /** Called just before a delete or discard pops the screen. */
  onLeave?: () => void;
}): React.ReactElement {
  const { t, mode } = useTheme();
  const insets = useSafeAreaInsets();
  const now = useNow();
  const writeState = useEventWriteState(event);
  const threads = (mailStore as any)((s: any) => s.threads) as Record<string, Thread>;
  const thread = useMemo(() => eventThread(threads, event), [threads, event]);
  // With calendars from more than one account, the source line names the
  // account too; with one, the calendar's name says it all.
  const manyAccounts = (mailStore as any)((s: any) => {
    const ids = new Set<string>();
    for (const row of Object.values(s.calendars as Record<string, Calendar>)) if (!row.deleted) ids.add(row.account_id);
    return ids.size > 1;
  }) as boolean;

  const st = () => mailStore.getState();
  const target = {
    account_id: event.account_id,
    calendar_google_id: event.calendar_google_id,
    google_id: event.google_id,
  };
  const color = calendarColor(calendar, t);
  const cancelled = event.status === "cancelled";
  const canEdit = !!calendar && editableEvent(event, calendar);
  const canRespond = !cancelled && canRespondToEvent(event, calendar);
  const unsaved = unsavedEvent(event);
  // Google's error on a synced write, named and sorted into retry or discard.
  const failure = event.write_error && !unsaved && !event.write_refused ? calendarWriteFailure(event.write_error, event) : null;
  // A refused create is discarded from its banner instead.
  const canDelete = canEdit && !unsaved;
  const locationUrl = safeCalendarUrl(event.location?.trim());
  const join = eventJoinUrl(event);
  const joinSoon = !!join && !event.all_day && event.start - now <= JOIN_SOON && event.end > now;
  const relative = cancelled ? null : eventRelative(event, now);
  const live = !!relative?.startsWith("Now");
  const ended = relative === "Ended";
  const urgent = !!relative && !event.all_day && !ended && event.start - now < URGENT;
  // Once the meeting is over the link is a plain row to open or copy.
  const joinButton = !!join && !cancelled && !ended;
  const joinLabel = meetingProvider(join) ?? "Meeting";

  // The header takes the title once the large one scrolls under it. Its
  // hairline shows as soon as anything scrolls under the opaque header, as on
  // the mail thread, so a half-hidden large title is cut by a rule instead of
  // sitting loose below the small one.
  const scrollY = useSharedValue(0);
  const [titleBottom, setTitleBottom] = useState(120);
  const onScroll = useAnimatedScrollHandler((e) => {
    scrollY.value = e.contentOffset.y;
  });
  const headerTitleStyle = useAnimatedStyle(() => ({
    opacity: interpolate(scrollY.value, [titleBottom - 24, titleBottom], [0, 1], "clamp"),
  }));
  const headerRuleStyle = useAnimatedStyle(() => ({
    opacity: interpolate(scrollY.value, [0, 8], [0, 1], "clamp"),
  }));
  const when = eventWhen(event, now);
  const zoneLine = calendarZoneLine(event, calendar);
  const repeating = !!(event.recurring || event.recurring_event_id);
  const organizer =
    event.organizer && !event.organizer.self && !event.attendees.some((g) => g.organizer) ? event.organizer : null;
  const otherGuests = event.attendees.filter((g) => !g.self).map((g) => ({ email: g.email, name: g.name }));
  // Only the organizer can change a series; a guest's reply covers the one
  // occurrence open here.
  const host = event.organizer ?? event.attendees.find((g) => g.organizer);
  const repeatNote =
    !canEdit && !canRespond && !host?.self && host && (host.name || host.email)
      ? `${describeRecurrence(event.series)}. Organized by ${host.name || host.email}.`
      : describeRecurrence(event.series);
  const provider = safeCalendarUrl(event.html_link);

  const back = () => (router.canGoBack() ? router.back() : router.replace("/calendar"));

  const remove = () =>
    confirmDelete(event, account, (scope) => {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      onLeave?.();
      if (unsaved) st().discardEvent(event._id);
      else st().deleteEvent({ ...target, scope });
      back();
    });

  // A reply to a repeating invitation can answer the whole series.
  const answer = (response: "accepted" | "tentative" | "declined") => {
    if (!event.recurring_event_id) return st().rsvpEvent({ ...target, response });
    Alert.alert("Reply to which events?", undefined, [
      { text: "This event", onPress: () => st().rsvpEvent({ ...target, response }) },
      { text: "All events", onPress: () => st().rsvpEvent({ ...target, response, scope: "all" }) },
      { text: "Cancel", style: "cancel" },
    ]);
  };

  // A new message to everyone else on the invitation, from the mailbox the
  // event lives in.
  const composeTo = (to: Array<{ email: string; name?: string }>, subject: string) => {
    st().startCompose("new");
    const { composeDraftId, drafts } = st();
    const draft = composeDraftId ? drafts[composeDraftId] : undefined;
    st().updateComposeDraft({
      account_id: event.account_id,
      ...(draft?.account_id !== event.account_id ? { from: undefined } : {}),
      to,
      subject,
    });
    router.push("/compose");
  };
  const emailGuests = () => composeTo(otherGuests, event.summary);

  // A mail link in the notes writes from Whisk; anything else goes to the
  // system, which can refuse (no app for the scheme).
  const openLink = (href: string) => {
    const mail = /^mailto:([^?]+)/i.exec(href);
    const email = mail ? decodeURIComponent(mail[1]).split(",")[0].trim() : "";
    if (email) return composeTo([{ email }], event.summary);
    Linking.openURL(href).catch(() => st().pushToast("Couldn’t open that link", "error"));
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: t.bg }]} edges={["top"]}>
      <View style={[styles.header, { backgroundColor: t.bg }]}>
        <Pressable onPress={back} hitSlop={10} accessibilityRole="button" accessibilityLabel="Back" style={styles.headerButton}>
          <Glyph name="chevron-back" size={23} color={t.inkMuted} />
        </Pressable>
        <Reanimated.View style={[styles.headerSpacer, headerTitleStyle]} pointerEvents="none">
          <Text numberOfLines={1} style={[styles.headerTitle, { color: t.ink }]} accessibilityElementsHidden importantForAccessibility="no">
            {event.summary || "Untitled event"}
          </Text>
        </Reanimated.View>
        <Pressable
          onPress={() => void Share.share({ message: shareText(event, join) }).catch(() => {})}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Share event"
          style={styles.headerButton}
        >
          <Glyph name="share-outline" size={21} color={t.inkMuted} />
        </Pressable>
        {canEdit ? (
          <Pressable
            onPress={() => router.push({ pathname: "/event/edit", params: { id: event._id } })}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Edit event"
            style={({ pressed }) => [styles.editButton, { borderColor: t.ruleStrong, backgroundColor: pressed ? t.bgHover : "transparent" }]}
          >
            <Text style={[styles.editText, { color: t.ink }]}>Edit</Text>
          </Pressable>
        ) : null}
        <Reanimated.View pointerEvents="none" style={[styles.headerRule, { backgroundColor: t.rule }, headerRuleStyle]} />
      </View>

      <Reanimated.ScrollView
        onScroll={onScroll}
        scrollEventThrottle={16}
        contentContainerStyle={{ paddingBottom: insets.bottom + 28 }}
      >
        <View style={styles.top}>
          <View style={styles.source}>
            <CalendarDot color={color} size={9} hollow={isTentative(event)} />
            <Text numberOfLines={1} style={[styles.sourceText, { color: t.inkMuted }]}>
              {calendar?.summary ?? account?.email ?? "Calendar"}
              {manyAccounts && calendar?.summary && account?.email && account.email !== calendar.summary ? (
                <Text style={{ color: t.inkFaint }}>{` · ${account.email}`}</Text>
              ) : null}
            </Text>
            {calendar && !writableCalendar(calendar) ? (
              <Text style={[styles.sourceNote, { color: t.inkFaint }]}>Read-only</Text>
            ) : null}
          </View>

          <View style={styles.titleRow} onLayout={(e) => setTitleBottom(e.nativeEvent.layout.y + e.nativeEvent.layout.height)}>
            <View
              style={[
                styles.titleBar,
                isTentative(event)
                  ? { borderColor: color, borderWidth: 1.5, backgroundColor: calendarTint(color, t, 0.12) }
                  : { backgroundColor: color },
              ]}
            />
            <Text
              selectable
              accessibilityRole="header"
              style={[
                styles.title,
                { color: cancelled ? t.inkMuted : t.ink },
                cancelled && { textDecorationLine: "line-through" },
              ]}
            >
              {event.summary || "Untitled event"}
            </Text>
          </View>

          <View style={styles.when} accessible accessibilityLabel={`${when.date}, ${when.time}${relative ? `, ${relative}` : ""}`}>
            <Text style={[styles.whenDate, { color: t.ink }]}>{when.date}</Text>
            <View style={styles.whenTimeRow}>
              <Text style={[styles.whenTime, { color: t.inkMuted }]}>
                {when.time}
                {when.duration ? <Text style={{ color: t.inkFaint }}>{`  ${when.duration}`}</Text> : null}
              </Text>
              {urgent ? (
                <View style={[styles.chip, { backgroundColor: live ? t.accent : t.accentSoft }]}>
                  <Text style={[styles.chipText, { color: live ? t.accentInk : t.accent }]}>{relative}</Text>
                </View>
              ) : ended ? (
                <Text style={[styles.ended, { color: t.inkFaint }]}>Ended</Text>
              ) : relative ? (
                <Text style={[styles.relative, { color: t.inkMuted }]}>{relative}</Text>
              ) : null}
            </View>
            {zoneLine ? <Text style={[styles.note, { color: t.inkFaint }]}>{zoneLine}</Text> : null}
            {repeating ? (
              <View style={styles.repeat}>
                <Glyph name="repeat" size={14} color={t.inkFaint} />
                <Text style={[styles.note, { color: t.inkFaint, flex: 1 }]}>
                  {repeatNote}
                </Text>
              </View>
            ) : null}
          </View>

          {cancelled ? (
            <View style={[styles.cancelled, { backgroundColor: t.bgSunken }]}>
              <Glyph name="close-circle-outline" size={16} color={t.inkMuted} />
              <Text style={[styles.cancelledText, { color: t.inkMuted }]}>This event was canceled</Text>
            </View>
          ) : null}

          <WriteBanner
            state={writeState}
            message={event.write_error}
            unsaved={unsaved}
            refused={!!event.write_refused}
            failure={failure}
            t={t}
            onRetry={() => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              st().retryEvent(event._id);
            }}
            onDiscard={remove}
            onDiscardChange={() => {
              const discard = () => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                if (failure?.what === "create") onLeave?.();
                st().discardCalendarWrite(target);
                if (failure?.what === "create") back();
              };
              // Dropping a create removes the event, so it asks first; giving
              // up on a refused edit only puts Google's copy back.
              if (failure?.what !== "create") return discard();
              Alert.alert("Discard this event?", "Google Calendar never added it, so it goes from this phone too.", [
                { text: "Cancel", style: "cancel" },
                { text: "Discard event", style: "destructive", onPress: discard },
              ]);
            }}
            onDismiss={() => st().markEventWriteError(event._id, null)}
          />

          {joinButton && join ? (
            <View style={styles.joinRow}>
              <Pressable
                onPress={() => {
                  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  openLink(join);
                }}
                onLongPress={() => copy(join, "Meeting link")}
                accessibilityRole="button"
                accessibilityLabel={`Join ${joinLabel}`}
                style={({ pressed }) => [
                  styles.join,
                  joinSoon
                    ? { backgroundColor: t.accent, opacity: pressed ? 0.85 : 1 }
                    : { backgroundColor: pressed ? t.bgHover : t.bgRaised, borderColor: t.ruleStrong, borderWidth: 1 },
                ]}
              >
                <Glyph name="videocam" size={18} color={joinSoon ? t.accentInk : t.accent} />
                <Text style={[styles.joinText, { color: joinSoon ? t.accentInk : t.ink }]}>
                  Join {meetingProvider(join) ?? "meeting"}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => copy(join, "Meeting link")}
                accessibilityRole="button"
                accessibilityLabel="Copy meeting link"
                style={({ pressed }) => [styles.joinCopy, { borderColor: t.ruleStrong, backgroundColor: pressed ? t.bgHover : t.bgRaised }]}
              >
                <Glyph name="copy-outline" size={18} color={t.inkMuted} />
              </Pressable>
            </View>
          ) : null}

          {canRespond ? (
            <RsvpControl
              response={event.my_response}
              ended={ended}
              t={t}
              onAnswer={answer}
            />
          ) : null}
        </View>

        <View style={styles.sections}>
          {join && !cancelled && !joinButton ? (
            <DetailRow
              icon="videocam-outline"
              t={t}
              label={`Open ${joinLabel} link`}
              onPress={() => openLink(join)}
              onLongPress={() => copy(join, "Meeting link")}
              trailing={
                <Pressable
                  onPress={() => copy(join, "Meeting link")}
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel="Copy meeting link"
                  style={styles.trailing}
                >
                  <Glyph name="copy-outline" size={17} color={t.inkFaint} />
                </Pressable>
              }
            >
              <Text numberOfLines={1} style={[styles.rowTitle, { color: t.ink }]}>
                {joinLabel} link
              </Text>
              <Text style={[styles.rowDetail, { color: t.inkFaint }]}>Meeting ended</Text>
            </DetailRow>
          ) : null}

          {event.location?.trim() && !(locationUrl && locationUrl === join) ? (
            <DetailRow
              icon={locationUrl ? "link-outline" : "location-outline"}
              t={t}
              label={locationUrl ? `Open ${locationLabel(event.location)}` : `Open ${event.location.trim()} in Maps`}
              onPress={() => openLink(locationUrl ?? mapsUrl(event.location!.trim()))}
              onLongPress={() => copy(event.location!.trim(), "Location")}
              trailing={<Glyph name={locationUrl ? "open-outline" : "map-outline"} size={16} color={t.inkFaint} style={styles.trailing} />}
            >
              <Text numberOfLines={3} style={[styles.rowTitle, { color: t.ink }]}>
                {locationUrl ? locationLabel(event.location) : event.location.trim()}
              </Text>
              <Text style={[styles.rowDetail, { color: t.inkFaint }]}>{locationUrl ? "Open link" : "Open in Maps"}</Text>
            </DetailRow>
          ) : null}

          {thread ? (
            <DetailRow
              icon="mail-outline"
              t={t}
              label={`Open email: ${thread.subject}`}
              onPress={() => openThreadScreen(thread._id)}
              trailing={<Glyph name="chevron-forward" size={16} color={t.inkFaint} style={styles.trailing} />}
            >
              <Text numberOfLines={1} style={[styles.rowTitle, { color: t.ink }]}>
                {thread.subject || "(no subject)"}
              </Text>
              {thread.snippet ? (
                <Text numberOfLines={1} style={[styles.rowDetail, { color: t.inkFaint }]}>
                  {thread.snippet}
                </Text>
              ) : null}
            </DetailRow>
          ) : null}

          {organizer ? (
            <DetailRow icon="person-outline" t={t} onLongPress={() => copy(organizer.email, "Email address")} label={`Organized by ${organizer.name || organizer.email}`}>
              <Text numberOfLines={1} style={[styles.rowTitle, { color: t.ink }]}>
                {organizer.name || organizer.email}
              </Text>
              <Text style={[styles.rowDetail, { color: t.inkFaint }]}>Organizer</Text>
            </DetailRow>
          ) : null}

          {/* Your own event with no one invited lists only you: no section. */}
          {eventHasGuests(event.attendees) ? (
            <GuestList
              attendees={event.attendees}
              t={t}
              mode={mode}
              onCopy={(email) => copy(email, "Email address")}
              onEmail={otherGuests.length ? emailGuests : undefined}
            />
          ) : null}

          {event.description?.trim() ? (
            <DetailRow icon="document-text-outline" t={t}>
              <EventDetailNotes text={event.description} t={t} onLink={openLink} />
            </DetailRow>
          ) : null}

          {showInCalendar ? (
            <DetailRow
              icon="calendar-clear-outline"
              t={t}
              label={`Show ${showInCalendar.label} in calendar`}
              onPress={showInCalendar.onPress}
              trailing={<Glyph name="chevron-forward" size={16} color={t.inkFaint} style={styles.trailing} />}
            >
              <Text style={[styles.rowTitle, { color: t.ink }]}>Show in calendar</Text>
              <Text numberOfLines={1} style={[styles.rowDetail, { color: t.inkFaint }]}>{showInCalendar.label}</Text>
            </DetailRow>
          ) : null}

          {provider ? (
            <DetailRow
              icon="logo-google"
              t={t}
              label="Open in Google Calendar"
              onPress={() => openLink(provider)}
              trailing={<Glyph name="open-outline" size={16} color={t.inkFaint} style={styles.trailing} />}
            >
              <Text style={[styles.rowTitle, { color: t.ink }]}>Open in Google Calendar</Text>
            </DetailRow>
          ) : null}

          {canDelete ? (
            <Pressable
              onPress={remove}
              accessibilityRole="button"
              accessibilityLabel="Delete event"
              style={({ pressed }) => [styles.delete, { borderTopColor: t.rule, backgroundColor: pressed ? t.bgHover : "transparent" }]}
            >
              <Glyph name="trash-outline" size={18} color={t.danger} />
              <Text style={[styles.deleteText, { color: t.danger }]}>Delete event</Text>
            </Pressable>
          ) : null}
          <View style={[styles.endRule, { backgroundColor: t.rule }]} />
        </View>
      </Reanimated.ScrollView>
    </SafeAreaView>
  );
}

/** The frame while the event is not on this phone: deleted, on a removed
 *  account, or a link from a push that has not synced yet. */
export function EventMissing({ loading }: { loading: boolean }): React.ReactElement {
  const { t } = useTheme();
  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: t.bg }]} edges={["top"]}>
      <View style={styles.header}>
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : router.replace("/calendar"))}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel="Back"
          style={styles.headerButton}
        >
          <Glyph name="chevron-back" size={23} color={t.inkMuted} />
        </Pressable>
      </View>
      {loading ? (
        <View style={styles.loading}>
          {[0.55, 0.8, 0.4].map((w) => (
            <View key={w} style={[styles.loadingBar, { backgroundColor: t.bgSunken, width: `${w * 100}%` }]} />
          ))}
        </View>
      ) : (
        <View style={styles.missing}>
          <Glyph name="calendar-clear-outline" size={34} color={t.inkFaint} />
          <Text style={[styles.missingTitle, { color: t.ink }]}>This event isn’t here anymore</Text>
          <Text style={[styles.missingBody, { color: t.inkMuted }]}>It was deleted, or its calendar was removed.</Text>
          <Pressable
            onPress={() => router.replace("/calendar")}
            accessibilityRole="button"
            accessibilityLabel="Open calendar"
            style={({ pressed }) => [styles.missingButton, { borderColor: t.ruleStrong, backgroundColor: pressed ? t.bgHover : t.bgRaised }]}
          >
            <Text style={[styles.editText, { color: t.ink }]}>Open calendar</Text>
          </Pressable>
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  // Above the scroll view so nothing draws over it while the content bounces.
  header: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, height: 46, zIndex: 1 },
  headerButton: { minWidth: 38, height: 38, alignItems: "center", justifyContent: "center" },
  headerSpacer: { flex: 1, minWidth: 0, paddingHorizontal: 4 },
  headerTitle: { fontFamily: fonts.uiSemiBold, fontSize: 15 },
  headerRule: { position: "absolute", left: 0, right: 0, bottom: 0, height: StyleSheet.hairlineWidth },
  editButton: {
    height: 32,
    paddingHorizontal: 15,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    marginLeft: 4,
    marginRight: 6,
  },
  editText: { fontFamily: fonts.uiMedium, fontSize: 14 },
  top: { paddingHorizontal: 20, paddingTop: 6, paddingBottom: 18, gap: 14 },
  source: { flexDirection: "row", alignItems: "center", gap: 7 },
  sourceText: { fontFamily: fonts.uiMedium, fontSize: 13, flexShrink: 1 },
  sourceNote: { fontFamily: fonts.mono, fontSize: 10.5 },
  titleRow: { flexDirection: "row", gap: 12, marginTop: -4 },
  titleBar: { width: 4, borderRadius: 2, marginVertical: 5 },
  title: { flex: 1, fontFamily: fonts.readSemiBold, fontSize: 27, lineHeight: 33 },
  when: { gap: 3 },
  whenDate: { fontFamily: fonts.uiMedium, fontSize: 16, lineHeight: 22 },
  whenTimeRow: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 },
  whenTime: { fontFamily: fonts.ui, fontSize: 15, lineHeight: 21 },
  chip: { borderRadius: 7, paddingHorizontal: 8, paddingVertical: 2 },
  chipText: { fontFamily: fonts.uiSemiBold, fontSize: 12 },
  ended: { fontFamily: fonts.mono, fontSize: 11 },
  relative: { fontFamily: fonts.uiMedium, fontSize: 13 },
  note: { fontFamily: fonts.ui, fontSize: 13, lineHeight: 18 },
  repeat: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 3 },
  cancelled: { flexDirection: "row", alignItems: "center", gap: 8, borderRadius: 10, padding: 10 },
  cancelledText: { fontFamily: fonts.uiMedium, fontSize: 13.5 },
  joinRow: { flexDirection: "row", gap: 8 },
  join: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    height: 48,
    borderRadius: 24,
  },
  joinText: { fontFamily: fonts.uiSemiBold, fontSize: 15.5 },
  joinCopy: {
    width: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  sections: {},
  rowTitle: { fontFamily: fonts.uiMedium, fontSize: 15, lineHeight: 20 },
  rowDetail: { fontFamily: fonts.ui, fontSize: 13, lineHeight: 18 },
  trailing: { marginTop: 2 },
  delete: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 15,
    paddingHorizontal: 20,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  deleteText: { fontFamily: fonts.uiMedium, fontSize: 15 },
  endRule: { height: StyleSheet.hairlineWidth },
  loading: { padding: 22, gap: 12 },
  loadingBar: { height: 14, borderRadius: 4 },
  missing: { alignItems: "center", paddingTop: 90, paddingHorizontal: 40, gap: 8 },
  missingTitle: { fontFamily: fonts.readSemiBold, fontSize: 20, marginTop: 6, textAlign: "center" },
  missingBody: { fontFamily: fonts.ui, fontSize: 14, textAlign: "center", lineHeight: 20 },
  missingButton: {
    marginTop: 14,
    height: 38,
    paddingHorizontal: 18,
    borderRadius: 19,
    borderWidth: 1,
    justifyContent: "center",
  },
});
