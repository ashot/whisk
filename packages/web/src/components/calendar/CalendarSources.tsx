import React from "react";
import {
  calendarKey,
  calendarVisible,
  writableCalendar,
} from "@mail/shared/src/lib/calendar";
import type {
  Calendar as CalendarRow,
  CalendarPreferences,
} from "@mail/shared/src/lib/calendarTypes";
import { mailStore } from "../../store/mailStore";
import { Chevron } from "./Chevron";

type Props = {
  accounts: Array<{ _id: string; email: string }>;
  calendars: CalendarRow[];
  visible: CalendarRow[];
  preferences: CalendarPreferences;
};

export const showAllCalendars = () => mailStore.getState().setHiddenCalendars([]);

function Dot({ calendar }: { calendar: CalendarRow }): React.ReactElement {
  return (
    <i
      className="calendar-dot"
      style={{ backgroundColor: calendar.color || "var(--m-accent)" }}
    />
  );
}

/** The shown calendars as chips; opens a menu to show or hide each one. */
export function CalendarSources({
  accounts,
  calendars,
  visible,
  preferences,
}: Props): React.ReactElement {
  const hideAll = () =>
    mailStore
      .getState()
      .setHiddenCalendars(
        calendars.map((calendar) => calendarKey(calendar.account_id, calendar.google_id)),
      );
  const toggle = (calendar: CalendarRow) =>
    mailStore.getState().toggleCalendar(calendarKey(calendar.account_id, calendar.google_id));
  return (
    <details
      className="calendar-sources"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.currentTarget.open = false;
          e.currentTarget.querySelector("summary")?.focus();
        }
      }}
    >
      <summary aria-label={`${visible.length} of ${calendars.length} calendars shown`}>
        <span className="calendar-source-chips">
          {visible.length ? (
            visible.slice(0, 4).map((calendar) => (
              <span className="calendar-source-chip" key={calendar._id}>
                <Dot calendar={calendar} />
                <span className="calendar-source-name">{calendar.summary}</span>
              </span>
            ))
          ) : (
            <span className="calendar-source-chip">
              <span className="calendar-wide">No calendars shown</span>
              <span className="calendar-narrow">None shown</span>
            </span>
          )}
          {visible.length > 4 && (
            <span className="calendar-source-chip">+{visible.length - 4}</span>
          )}
        </span>
        {visible.length < calendars.length && visible.length > 0 && (
          <span className="calendar-source-hidden">
            {calendars.length - visible.length} hidden
          </span>
        )}
        <Chevron down />
      </summary>
      <div className="calendar-source-menu">
        <header>
          <strong>Calendars</strong>
          <div>
            <button onClick={showAllCalendars}>Show all</button>
            <button onClick={hideAll}>Hide all</button>
          </div>
        </header>
        {accounts
          .filter((account) =>
            calendars.some((calendar) => calendar.account_id === account._id),
          )
          .map((account) => (
            <section key={account._id}>
              <h3>{account.email}</h3>
              {calendars
                .filter((calendar) => calendar.account_id === account._id)
                .map((calendar) => (
                  <label key={calendar._id}>
                    <input
                      type="checkbox"
                      checked={calendarVisible(calendar, preferences)}
                      onChange={() => toggle(calendar)}
                    />
                    <Dot calendar={calendar} />
                    <span>{calendar.summary}</span>
                    {!writableCalendar(calendar) && <small>Read-only</small>}
                  </label>
                ))}
            </section>
          ))}
      </div>
    </details>
  );
}
