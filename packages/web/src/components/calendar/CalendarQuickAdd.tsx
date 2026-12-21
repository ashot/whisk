import React, { useMemo, useState } from "react";
import { calendarKey } from "@mail/shared/src/lib/calendar";
import { parseQuickEvent } from "@mail/shared/src/lib/calendarQuickAdd";
import type { Calendar, CalendarEventInput } from "@mail/shared/src/lib/calendarTypes";
import { mailStore, newEventClientId } from "../../store/mailStore";
import { clock } from "./format";

const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" });
const utcDayFormat = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

/** A new event typed as a sentence. It reads the text as you type, shows
 *  what it understood, and adds the event on Enter, here at once and synced
 *  behind it, so it works offline too. */
export function CalendarQuickAdd({
  calendars,
  onAdded,
  onDetails,
}: {
  /** Calendars an event can be added to, the default first. */
  calendars: Calendar[];
  onAdded: (payload: CalendarEventInput) => void;
  /** Open the full form at the time the text names. */
  onDetails: (range: { start: number; end: number }) => void;
}): React.ReactElement | null {
  const [text, setText] = useState("");
  const [chosen, setChosen] = useState<string | null>(null);
  // Re-read on each keystroke against the clock at that moment.
  const parsed = useMemo(() => parseQuickEvent(text, Date.now()), [text]);
  const calendar =
    calendars.find((row) => calendarKey(row.account_id, row.google_id) === chosen) ?? calendars[0];
  if (!calendar) return null;
  const add = () => {
    if (!parsed) return;
    const payload: CalendarEventInput = {
      account_id: calendar.account_id,
      calendar_google_id: calendar.google_id,
      summary: parsed.summary,
      start: parsed.start,
      end: parsed.end,
      all_day: parsed.all_day,
      ...(parsed.location ? { location: parsed.location } : {}),
      ...(parsed.attendees.length ? { attendees: parsed.attendees } : {}),
    };
    mailStore.getState().createEvent({ ...payload, client_id: newEventClientId() });
    setText("");
    onAdded(payload);
  };
  const when = parsed
    ? parsed.all_day
      ? `${utcDayFormat.format(parsed.start)} · all day`
      : `${dayFormat.format(parsed.start)} · ${clock.formatRange(parsed.start, parsed.end)}`
    : null;
  return (
    <form
      className={`calendar-quick${parsed ? " has-text" : ""}`}
      onSubmit={(event) => {
        event.preventDefault();
        add();
      }}
    >
      <label className="calendar-quick-field">
        <svg viewBox="0 0 18 18" aria-hidden>
          <path d="M9 3.5v11M3.5 9h11" />
        </svg>
        <input
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && text) {
              event.stopPropagation();
              setText("");
            }
          }}
          placeholder="Add an event: “Lunch with Sam at Tartine tomorrow 1pm”"
          aria-label="New event, typed as a sentence"
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="done"
        />
        {parsed && (
          <kbd className="calendar-quick-enter" aria-hidden>
            ↵
          </kbd>
        )}
      </label>
      {parsed && (
        <div className="calendar-quick-preview" aria-live="polite">
          <span className="calendar-quick-dot" style={{ background: calendar.color || "var(--m-accent)" }} />
          <strong>{parsed.summary}</strong>
          <span>{when}</span>
          {parsed.location && <span>📍 {parsed.location}</span>}
          {parsed.attendees.length > 0 && (
            <span>
              {parsed.attendees.length === 1 ? parsed.attendees[0] : `${parsed.attendees.length} guests`}
            </span>
          )}
          {calendars.length > 1 && (
            <select
              className="calendar-quick-calendar"
              aria-label="Calendar"
              value={calendarKey(calendar.account_id, calendar.google_id)}
              onChange={(event) => setChosen(event.target.value)}
            >
              {calendars.map((row) => (
                <option key={row._id} value={calendarKey(row.account_id, row.google_id)}>
                  {row.summary}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            className="calendar-quick-details"
            onClick={() => onDetails({ start: parsed.start, end: parsed.end })}
          >
            More options
          </button>
        </div>
      )}
    </form>
  );
}
