import React, { useState } from "react";
import { calendarErrorMessage } from "@mail/shared/src/lib/calendar";
import { accountCalendarProblem } from "@mail/shared/src/lib/calendarTrouble";
import type {
  Calendar as CalendarRow,
  CalendarPreferences,
  CalendarZoom,
} from "@mail/shared/src/lib/calendarTypes";
import type { Account } from "../../store/types";
import { mailStore } from "../../store/mailStore";
import { refreshSync } from "../../sync/ConvexSync";
import { CalendarSources } from "./CalendarSources";
import { CalendarZoomControl } from "./CalendarZoom";

type Props = {
  accounts: Account[];
  calendars: CalendarRow[];
  visible: CalendarRow[];
  preferences: CalendarPreferences;
  syncError: string | null | undefined;
  zoom: CalendarZoom;
  onZoom: (zoom: CalendarZoom) => void;
};

const zone = () =>
  Intl.DateTimeFormat().resolvedOptions().timeZone.replaceAll("_", " ");

/** Calendar chips, sync status, time zone, density and refresh, on one
 *  line. */
export function CalendarToolbar({
  accounts,
  calendars,
  visible,
  preferences,
  syncError,
  zoom,
  onZoom,
}: Props): React.ReactElement {
  const [retrying, setRetrying] = useState(false);
  // Sync trouble lives in the toolbar as a one-line status, never as a card
  // above the feed: the row is always there, so the timeline never moves.
  // Only sync trouble: a change Google refused is the event's to show.
  const failing = accounts.filter((account) => accountCalendarProblem(account)?.kind === "sync");
  const syncIssue =
    failing.length === 1
      ? `${failing[0].email} isn't syncing`
      : failing.length > 1
        ? `${failing.length} accounts aren't syncing`
        : syncError
          ? "Calendar isn't syncing"
          : null;
  const syncIssueDetail = [
    ...failing.map((account) => `${account.email}: ${accountCalendarProblem(account)!.text}`),
    syncError,
  ]
    .filter(Boolean)
    .join("\n");
  const retry = async () => {
    if (retrying) return;
    setRetrying(true);
    try {
      // Queued like every write: it reaches the server whenever it can.
      for (const account of failing)
        mailStore.getState().retryCalendarWrites({ account_id: account._id });
      // The action posts its own toast.
      await refreshSync();
    } catch (failure) {
      mailStore.getState().pushToast(calendarErrorMessage(failure), "error");
    } finally {
      setRetrying(false);
    }
  };
  return (
    <div className="calendar-toolbar">
      <CalendarSources
        accounts={accounts}
        calendars={calendars}
        visible={visible}
        preferences={preferences}
      />
      {/* Mounted whether or not there is trouble, so a screen reader hears
          the issue the moment it appears. */}
      <span className="calendar-sr" role="status">
        {syncIssue}
      </span>
      {syncIssue && (
        <span className="calendar-sync-issue" title={syncIssueDetail} aria-hidden>
          <i className="calendar-dot" />
          <span className="calendar-wide">{syncIssue}</span>
          <span className="calendar-narrow">Not syncing</span>
        </span>
      )}
      <span className="calendar-zone" title="Times are shown in this zone">
        {zone()}
      </span>
      <CalendarZoomControl zoom={zoom} onChange={onZoom} />
      <button
        className="calendar-refresh"
        disabled={retrying}
        aria-label={syncIssue ? "Retry calendar sync" : "Refresh calendars"}
        onClick={() => {
          if (syncIssue) {
            void retry();
            return;
          }
          void refreshSync();
          mailStore.getState().pushToast("Refreshing calendar");
        }}
        title={syncIssue ? syncIssueDetail : "Refresh calendars"}
      >
        {retrying ? "Retrying…" : syncIssue ? "Retry" : "Refresh"}
      </button>
    </div>
  );
}
