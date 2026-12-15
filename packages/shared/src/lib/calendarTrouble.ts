import type { CalendarEvent } from "./calendarTypes";
import { calendarWriteFailure, type CalendarWriteFailure } from "./eventDetail";

// The one line a calendar shows when something is wrong, worded by what is
// wrong. A calendar that can't sync from Google "isn't syncing"; a single
// change Google refused is a change that didn't reach it, and sync itself is
// fine. The two never share copy.

type TroubleAccount = {
  _id: string;
  email: string;
  calendar_enabled?: boolean;
  calendar_error?: string;
  calendar_write_error?: string;
};

export type CalendarTrouble =
  | { kind: "sync"; text: string; accountIds: string[] }
  | { kind: "write"; text: string; accountIds: string[]; eventId: string | null };

// The REST client words a failed call "Calendar PATCH /calendar/v3/… failed
// (400): …"; only writes use these methods.
const WRITE_CALL = /\bCalendar (?:POST|PUT|PATCH|DELETE) \/calendar\/v3\//;

/** Whether an account error is a refused write rather than a sync failure. */
export function isCalendarWriteError(error: string | undefined): boolean {
  return !!error && WRITE_CALL.test(error);
}

export function calendarTrouble(
  accounts: TroubleAccount[],
  events: CalendarEvent[],
  syncError: string | null,
): CalendarTrouble | null {
  // A server from before the two were apart sent a refused write as
  // calendar_error too; the same text in both, or text naming a Calendar
  // write call, is a write, not sync. The event that was refused carries
  // its own write_error, so the account's copy adds nothing below.
  const failing = accounts.filter(
    (a) =>
      a.calendar_enabled &&
      a.calendar_error &&
      a.calendar_error !== a.calendar_write_error &&
      !isCalendarWriteError(a.calendar_error),
  );
  if (failing.length || syncError)
    return {
      kind: "sync",
      text:
        failing.length === 1
          ? `${failing[0].email} isn't syncing`
          : failing.length > 1
            ? `${failing.length} accounts aren't syncing`
            : "Calendar isn't syncing",
      accountIds: failing.map((a) => a._id),
    };
  const refused = events.filter((e) => e.write_error && !e.deleted);
  const writing = accounts.filter((a) => a.calendar_enabled && a.calendar_write_error);
  if (!refused.length && !writing.length) return null;
  const first = refused.reduce<CalendarEvent | null>((a, b) => (!a || b.start < a.start ? b : a), null);
  return {
    kind: "write",
    text: refused.length > 1 ? `${refused.length} changes didn't reach Google Calendar` : "A change didn't reach Google Calendar",
    accountIds: [...new Set([...writing.map((a) => a._id), ...refused.map((e) => e.account_id)])],
    eventId: first?._id ?? null,
  };
}

export type AccountCalendarProblem = {
  kind: "sync" | "write";
  /** What went wrong, in words. Never the server's raw error. */
  text: string;
  /** Sending again can help (the network, Google's 5xx, a sync to rerun),
   *  so Try again is offered. A refusal fails the same way every time. */
  retryable: boolean;
  /** Worth a red mark: trouble the person can act on here. A refused
   *  change with no event left to show it reads quietly. */
  urgent: boolean;
  /** The event carrying the refused change, to open or discard. */
  event?: CalendarEvent;
  failure?: CalendarWriteFailure;
};

/** One account's calendar trouble as its settings card shows it, read the
 *  way calendarTrouble reads it. `failed` is an event of that account
 *  carrying a refused write, if the store has one. */
export function accountCalendarProblem(
  account: TroubleAccount,
  failed?: CalendarEvent | null,
): AccountCalendarProblem | null {
  const legacyWrite =
    !!account.calendar_error &&
    (account.calendar_error === account.calendar_write_error || isCalendarWriteError(account.calendar_error));
  if (account.calendar_error && !legacyWrite)
    return {
      kind: "sync",
      text: /\(401\)|invalid_grant|reconnect/i.test(account.calendar_error)
        ? "Calendar isn't syncing. Google signed this account out; reconnect it."
        : "Calendar isn't syncing with Google right now.",
      retryable: true,
      urgent: true,
    };
  if (failed?.write_error) {
    const failure = calendarWriteFailure(failed.write_error, failed);
    return {
      kind: "write",
      text: `${failed.summary || "Untitled event"}: ${failure.title}${failure.detail ? ` ${failure.detail}` : ""}`,
      retryable: failure.retryable,
      urgent: true,
      event: failed,
      failure,
    };
  }
  // A refused write only an older server left in calendar_error, with no
  // event still carrying it, was discarded: nothing is left to show.
  if (!account.calendar_write_error) return null;
  const failure = calendarWriteFailure(account.calendar_write_error);
  return {
    kind: "write",
    text: failure.retryable
      ? `${failure.title}${failure.detail ? ` ${failure.detail}` : ""}`
      : "A change didn't reach Google Calendar.",
    retryable: failure.retryable,
    urgent: failure.retryable,
    failure,
  };
}
