import React, { useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from "react-native";
import Reanimated, { cubicBezier, FadeIn, useReducedMotion } from "react-native-reanimated";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import type { CalendarEvent, CalendarResponse } from "@mail/shared/src/lib/calendarTypes";
import {
  guestReplies,
  guestRepliesLine,
  sortedGuests,
  type CalendarWriteFailure,
} from "@mail/shared/src/lib/eventDetail";
import { Avatar } from "../Avatar";
import { fonts, type Theme } from "../../lib/theme";
import { calendarTint } from "./primitives";

// The pieces of the event detail screen that carry state: the write banner,
// the RSVP control, a labeled section row, and the guest list.

type Guest = CalendarEvent["attendees"][number];
type Reply = Exclude<CalendarResponse, "needsAction">;

/** A decorative icon: screen readers skip it, the control's label speaks. */
export function Glyph(props: React.ComponentProps<typeof Ionicons>): React.ReactElement {
  return <Ionicons accessibilityElementsHidden importantForAccessibility="no" {...props} />;
}

// ————— write state —————

/** "Waiting to reach Google Calendar" while a change is queued, or the
 *  failure in plain words. A create this phone never got onto the server:
 *  Try again or Discard. A change the server refused and already rolled
 *  back: Dismiss. Google's own error: Try again only when sending again can
 *  work (Google or the network had trouble), and Discard my change, which
 *  closes the failed write and puts back Google's copy of the event. */
export function WriteBanner({
  state,
  message,
  unsaved,
  refused,
  failure,
  t,
  onRetry,
  onDiscard,
  onDiscardChange,
  onDismiss,
}: {
  state: "pending" | "error" | null;
  message?: string;
  /** A create the server refused: it exists only on this phone. */
  unsaved: boolean;
  /** An edit, reply or delete the server refused: already undone here. */
  refused: boolean;
  /** Google's error on a synced write, in words (calendarWriteFailure). */
  failure: CalendarWriteFailure | null;
  t: Theme;
  onRetry: () => void;
  onDiscard: () => void;
  onDiscardChange: () => void;
  onDismiss: () => void;
}): React.ReactElement | null {
  if (state === "pending") {
    return (
      <Reanimated.View
        entering={FadeIn.duration(160)}
        style={[styles.pending, { backgroundColor: t.bgSunken }]}
        accessibilityRole="text"
        accessibilityLabel="Change waiting to reach Google Calendar"
      >
        <ActivityIndicator size="small" color={t.inkFaint} />
        <Text style={[styles.pendingText, { color: t.inkMuted }]}>Waiting to reach Google Calendar</Text>
      </Reanimated.View>
    );
  }
  if (state !== "error") return null;
  const google = !unsaved && !refused && !!failure;
  const title = unsaved
    ? "Not added to Google Calendar"
    : refused
      ? "Your change wasn’t saved"
      : (failure?.title ?? "Your change didn’t reach Google Calendar");
  const detail = unsaved || refused ? message : failure?.detail;
  const retry = unsaved || (!refused && (failure?.retryable ?? true));
  const discardLabel = failure?.what === "create" ? "Discard event" : "Discard my change";
  const button = (label: string, onPress: () => void, icon?: React.ComponentProps<typeof Ionicons>["name"]) => (
    <Pressable
      key={label}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.smallButton, { backgroundColor: pressed ? t.bgHover : t.bgRaised, borderColor: t.ruleStrong }]}
    >
      {icon ? <Glyph name={icon} size={14} color={t.ink} /> : null}
      <Text style={[styles.smallButtonText, { color: t.ink }]}>{label}</Text>
    </Pressable>
  );
  const quiet = (label: string, onPress: () => void) => (
    <Pressable key={label} onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={6} style={styles.quietButton}>
      <Text style={[styles.smallButtonText, { color: t.danger }]}>{label}</Text>
    </Pressable>
  );
  return (
    <Reanimated.View
      entering={FadeIn.duration(160)}
      style={[
        styles.error,
        { backgroundColor: calendarTint(t.danger, t, 0.08), borderColor: calendarTint(t.danger, t, 0.35) },
      ]}
      accessibilityRole="alert"
    >
      <View style={styles.errorHead}>
        <Glyph name="alert-circle" size={17} color={t.danger} />
        <Text style={[styles.errorTitle, { color: t.danger }]}>{title}</Text>
      </View>
      {detail ? <Text style={[styles.errorMessage, { color: t.inkMuted }]}>{detail}</Text> : null}
      {refused && !unsaved ? (
        <Text style={[styles.errorMessage, { color: t.inkFaint }]}>The event is back the way it was.</Text>
      ) : null}
      <View style={styles.errorActions}>
        {refused && !unsaved ? button("Dismiss", onDismiss) : null}
        {retry ? button("Try again", onRetry, "refresh") : null}
        {/* Sending a refusal again fails the same way, so giving up on the
            change is the main way out; next to Try again it is the quiet one. */}
        {google ? (retry ? quiet(discardLabel, onDiscardChange) : button(discardLabel, onDiscardChange)) : null}
        {unsaved ? quiet("Discard", onDiscard) : null}
      </View>
    </Reanimated.View>
  );
}

// ————— RSVP —————

const REPLIES: Array<[Reply, string]> = [
  ["accepted", "Yes"],
  ["tentative", "Maybe"],
  ["declined", "No"],
];

const ENDED_REPLY: Record<string, string> = {
  accepted: "You said yes",
  tentative: "You said maybe",
  declined: "You said no",
};

/** "Going?" with Yes / Maybe / No. The pill slides to the answer. Once the
 *  occurrence has ended there is nothing left to answer: a quiet line says
 *  what the reply was. */
export function RsvpControl({
  response,
  ended,
  t,
  onAnswer,
}: {
  response: CalendarResponse | undefined;
  /** The event is over: the card folds to one line. */
  ended?: boolean;
  t: Theme;
  onAnswer: (reply: Reply) => void;
}): React.ReactElement {
  if (ended) {
    const said = response ? ENDED_REPLY[response] : undefined;
    return (
      <View style={styles.rsvpEnded} accessible accessibilityLabel={said ?? "You didn’t reply"}>
        <Glyph name={said ? "checkmark-circle-outline" : "remove-circle-outline"} size={15} color={said ? replyColor(response, t) : t.inkFaint} />
        <Text style={[styles.rsvpEndedText, { color: t.inkMuted }]}>{said ?? "You didn’t reply"}</Text>
      </View>
    );
  }
  return <RsvpCard response={response} t={t} onAnswer={onAnswer} />;
}

function RsvpCard({
  response,
  t,
  onAnswer,
}: {
  response: CalendarResponse | undefined;
  t: Theme;
  onAnswer: (reply: Reply) => void;
}): React.ReactElement {
  const [width, setWidth] = useState(0);
  const reduced = useReducedMotion();
  const index = REPLIES.findIndex(([reply]) => reply === response);
  const segment = width / REPLIES.length;
  const awaiting = !response || response === "needsAction";
  return (
    <View style={[styles.rsvp, { borderColor: t.rule, backgroundColor: t.bgRaised }]}>
      <View style={styles.rsvpHead}>
        <Text style={[styles.rsvpLabel, { color: t.ink }]}>Going?</Text>
        {awaiting ? (
          <View style={[styles.tag, { backgroundColor: t.accentSoft }]}>
            <Text style={[styles.tagText, { color: t.accent }]}>Reply needed</Text>
          </View>
        ) : null}
      </View>
      <View
        style={[styles.segmented, { backgroundColor: t.bgSunken }]}
        onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width - 6)}
        accessibilityRole="radiogroup"
        accessibilityLabel="Your response"
      >
        {index >= 0 && width > 0 ? (
          <Reanimated.View
            pointerEvents="none"
            style={[
              styles.segmentPill,
              {
                width: segment,
                backgroundColor: t.bgRaised,
                borderColor: t.ruleStrong,
                transform: [{ translateX: index * segment }],
                transitionProperty: "transform",
                transitionDuration: reduced ? 0 : 180,
                transitionTimingFunction: cubicBezier(0.23, 1, 0.32, 1),
              } as any,
            ]}
          />
        ) : null}
        {REPLIES.map(([reply, label]) => {
          const selected = reply === response;
          return (
            <Pressable
              key={reply}
              onPress={() => {
                if (selected) return;
                void Haptics.selectionAsync();
                onAnswer(reply);
              }}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              accessibilityLabel={`Going: ${label}`}
              style={styles.segment}
            >
              <Text
                style={[
                  styles.segmentText,
                  {
                    color: selected ? replyColor(reply, t) : t.inkMuted,
                    fontFamily: selected ? fonts.uiSemiBold : fonts.uiMedium,
                  },
                ]}
              >
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function replyColor(reply: string | undefined, t: Theme): string {
  if (reply === "accepted") return t.ok;
  if (reply === "declined") return t.danger;
  if (reply === "tentative") return t.star;
  return t.inkFaint;
}

// ————— sections —————

/** A detail row: a leading icon, then whatever the section shows. Pressable
 *  when it opens something. */
export function DetailRow({
  icon,
  t,
  onPress,
  onLongPress,
  label,
  trailing,
  children,
}: {
  icon: React.ComponentProps<typeof Ionicons>["name"];
  t: Theme;
  onPress?: () => void;
  onLongPress?: () => void;
  label?: string;
  trailing?: React.ReactNode;
  children: React.ReactNode;
}): React.ReactElement {
  const body = (
    <>
      <Glyph name={icon} size={19} color={t.inkFaint} style={styles.rowIcon} />
      <View style={styles.rowBody}>{children}</View>
      {trailing}
    </>
  );
  if (!onPress && !onLongPress) {
    return <View style={[styles.row, { borderTopColor: t.rule }]}>{body}</View>;
  }
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      accessibilityRole={onPress ? "button" : undefined}
      accessibilityLabel={label}
      style={({ pressed }) => [styles.row, { borderTopColor: t.rule, backgroundColor: pressed ? t.bgHover : "transparent" }]}
    >
      {body}
    </Pressable>
  );
}

// ————— guests —————

const GUEST_PREVIEW = 6;

const RESPONSE_LABEL: Record<string, string> = {
  accepted: "Yes",
  declined: "No",
  tentative: "Maybe",
};

const RESPONSE_ICON: Record<string, React.ComponentProps<typeof Ionicons>["name"]> = {
  accepted: "checkmark",
  declined: "close",
  tentative: "help",
};

/** The guest list: who is coming, with each answer, organizer first. Long
 *  lists open on request. */
export function GuestList({
  attendees,
  t,
  mode,
  onCopy,
  onEmail,
}: {
  attendees: Guest[];
  t: Theme;
  mode: "light" | "dark";
  onCopy: (email: string) => void;
  onEmail?: () => void;
}): React.ReactElement {
  const [open, setOpen] = useState(false);
  const guests = sortedGuests(attendees);
  const shown = open || guests.length <= GUEST_PREVIEW + 2 ? guests : guests.slice(0, GUEST_PREVIEW);
  const replies = guestRepliesLine(guestReplies(attendees));
  return (
    <View style={[styles.guests, { borderTopColor: t.rule }]}>
      <View style={styles.guestsHead}>
        <Glyph name="people-outline" size={19} color={t.inkFaint} style={styles.rowIcon} />
        <View style={styles.rowBody}>
          <Text style={[styles.rowTitle, { color: t.ink }]}>
            {guests.length} {guests.length === 1 ? "guest" : "guests"}
          </Text>
          {replies ? <Text style={[styles.rowDetail, { color: t.inkFaint }]}>{replies}</Text> : null}
        </View>
        {onEmail ? (
          <Pressable
            onPress={onEmail}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Email guests"
            style={({ pressed }) => [styles.pillButton, { borderColor: t.ruleStrong, backgroundColor: pressed ? t.bgHover : "transparent" }]}
          >
            <Glyph name="mail-outline" size={14} color={t.inkMuted} />
            <Text style={[styles.pillButtonText, { color: t.inkMuted }]}>Email</Text>
          </Pressable>
        ) : null}
      </View>
      {shown.map((guest) => {
        const status = guest.response_status ?? "needsAction";
        const name = guest.self ? "You" : guest.name || guest.email;
        const tags = [guest.organizer && "Organizer", guest.optional && "Optional"].filter(Boolean) as string[];
        const answer = RESPONSE_LABEL[status] ?? "Awaiting";
        return (
          <Pressable
            key={guest.email}
            onLongPress={() => onCopy(guest.email)}
            accessibilityLabel={`${name}${tags.length ? `, ${tags.join(", ")}` : ""}, ${answer}`}
            accessibilityHint="Long press to copy the email address"
            style={({ pressed }) => [styles.guest, { backgroundColor: pressed ? t.bgHover : "transparent" }]}
          >
            <View style={{ opacity: status === "declined" ? 0.55 : 1 }}>
              <Avatar address={{ email: guest.email, name: guest.name }} size={30} theme={t} mode={mode} />
              {RESPONSE_ICON[status] ? (
                <View style={[styles.guestBadge, { backgroundColor: replyColor(status, t), borderColor: t.bg }]}>
                  <Glyph name={RESPONSE_ICON[status]} size={9} color={t.bgRaised} />
                </View>
              ) : null}
            </View>
            <View style={styles.guestBody}>
              <Text
                numberOfLines={1}
                style={[
                  styles.guestName,
                  { color: status === "declined" ? t.inkMuted : t.ink },
                  status === "declined" && { textDecorationLine: "line-through" },
                ]}
              >
                {name}
              </Text>
              <Text numberOfLines={1} style={[styles.guestEmail, { color: t.inkFaint }]}>
                {[...tags, guest.name || guest.self ? guest.email : null].filter(Boolean).join(" · ")}
              </Text>
            </View>
            <Text style={[styles.guestAnswer, { color: status === "needsAction" ? t.inkFaint : replyColor(status, t) }]}>
              {answer}
            </Text>
          </Pressable>
        );
      })}
      {shown.length < guests.length || open ? (
        <Pressable
          onPress={() => setOpen(!open)}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel={open ? "Show fewer guests" : `Show all ${guests.length} guests`}
          style={styles.moreGuests}
        >
          <Text style={[styles.moreGuestsText, { color: t.accent }]}>
            {open ? "Show fewer" : `Show all ${guests.length} guests`}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  pending: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  pendingText: { fontFamily: fonts.ui, fontSize: 13.5 },
  error: { borderRadius: 12, borderWidth: 1, padding: 12, gap: 6 },
  errorHead: { flexDirection: "row", alignItems: "center", gap: 7 },
  errorTitle: { fontFamily: fonts.uiSemiBold, fontSize: 14, flex: 1 },
  errorMessage: { fontFamily: fonts.ui, fontSize: 13, lineHeight: 18, paddingLeft: 24 },
  errorActions: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 14, rowGap: 8, paddingLeft: 24, paddingTop: 4 },
  smallButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: 34,
    paddingHorizontal: 14,
    borderRadius: 17,
    borderWidth: 1,
  },
  smallButtonText: { fontFamily: fonts.uiMedium, fontSize: 13.5 },
  quietButton: { height: 34, justifyContent: "center" },
  rsvp: { borderWidth: 1, borderRadius: 14, padding: 12, gap: 10 },
  rsvpHead: { flexDirection: "row", alignItems: "center", gap: 8 },
  rsvpLabel: { fontFamily: fonts.uiSemiBold, fontSize: 15 },
  rsvpEnded: { flexDirection: "row", alignItems: "center", gap: 7 },
  rsvpEndedText: { fontFamily: fonts.ui, fontSize: 13.5 },
  tag: { borderRadius: 6, paddingHorizontal: 7, paddingVertical: 2 },
  tagText: { fontFamily: fonts.uiMedium, fontSize: 11.5 },
  segmented: { flexDirection: "row", borderRadius: 10, padding: 3, height: 42 },
  segmentPill: {
    position: "absolute",
    top: 3,
    left: 3,
    bottom: 3,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
  },
  segment: { flex: 1, alignItems: "center", justifyContent: "center" },
  segmentText: { fontSize: 14.5 },
  row: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
    paddingVertical: 13,
    paddingHorizontal: 20,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  rowIcon: { marginTop: 1, width: 20 },
  rowBody: { flex: 1, minWidth: 0, gap: 2 },
  rowTitle: { fontFamily: fonts.uiMedium, fontSize: 15, lineHeight: 20 },
  rowDetail: { fontFamily: fonts.ui, fontSize: 13, lineHeight: 18 },
  guests: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 13, paddingBottom: 6 },
  guestsHead: { flexDirection: "row", alignItems: "flex-start", gap: 12, paddingHorizontal: 20, paddingBottom: 6 },
  pillButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    height: 30,
    paddingHorizontal: 11,
    borderRadius: 15,
    borderWidth: 1,
  },
  pillButtonText: { fontFamily: fonts.uiMedium, fontSize: 13 },
  guest: { flexDirection: "row", alignItems: "center", gap: 11, paddingVertical: 7, paddingLeft: 52, paddingRight: 20 },
  guestBadge: {
    position: "absolute",
    right: -3,
    bottom: -3,
    width: 15,
    height: 15,
    borderRadius: 7.5,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  guestBody: { flex: 1, minWidth: 0 },
  guestName: { fontFamily: fonts.uiMedium, fontSize: 14.5 },
  guestEmail: { fontFamily: fonts.ui, fontSize: 12, marginTop: 1 },
  guestAnswer: { fontFamily: fonts.mono, fontSize: 11.5 },
  moreGuests: { paddingLeft: 52, paddingVertical: 8 },
  moreGuestsText: { fontFamily: fonts.uiMedium, fontSize: 13.5 },
});
