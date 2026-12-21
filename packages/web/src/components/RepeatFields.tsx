import React from "react";
import {
  type RepeatForm,
  type RepeatFreq,
  WEEKDAY_LONG,
  WEEKDAY_SHORT,
  repeatChoices,
  repeatUnit,
  weekdayOf,
} from "@mail/shared/src/lib/calendarRepeat";

/** The composer's Repeat field: a preset, then how often, which days and
 *  when it ends. The rule it makes comes from shared lib/calendarRepeat. */
export function RepeatFields({
  repeat,
  startDay,
  onChange,
}: {
  repeat: RepeatForm;
  startDay: string;
  onChange: (repeat: RepeatForm) => void;
}): React.ReactElement {
  const set = (patch: Partial<RepeatForm>) => onChange({ ...repeat, ...patch });
  const choices = repeatChoices(startDay, repeat.freq === "weekly" ? repeat.days : undefined);
  const start = Number.isFinite(weekdayOf(startDay)) ? weekdayOf(startDay) : 1;
  const repeating = repeat.freq !== "none" && repeat.freq !== "keep";
  return (
    <div className="calendar-repeat">
      <label className="calendar-field">
        <span>Repeat</span>
        <select
          aria-label="Repeat"
          value={repeat.freq}
          onChange={(e) => {
            const freq = e.target.value as RepeatFreq;
            set({
              freq,
              interval: freq === repeat.freq ? repeat.interval : 1,
              days: freq === "weekly" && !repeat.days.includes(start) ? [start] : repeat.days.length ? repeat.days : [start],
            });
          }}
        >
          {repeat.freq === "keep" && (
            <option value="keep">Repeats, as set in Google Calendar</option>
          )}
          {choices.map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
        </select>
      </label>
      {repeating && (
        <div className="calendar-repeat-detail">
          {repeat.freq !== "weekdays" && (
            <label className="calendar-repeat-every">
              <span>Every</span>
              <input
                type="number"
                min={1}
                max={99}
                aria-label="Repeat every"
                value={repeat.interval}
                onChange={(e) => set({ interval: Math.round(Number(e.target.value)) })}
              />
              <span>{repeatUnit(repeat.freq, repeat.interval)}</span>
            </label>
          )}
          {repeat.freq === "weekly" && (
            <div className="calendar-repeat-days" role="group" aria-label="Repeat on">
              {[1, 2, 3, 4, 5, 6, 0].map((day) => {
                const on = repeat.days.includes(day);
                return (
                  <button
                    key={day}
                    type="button"
                    aria-pressed={on}
                    aria-label={WEEKDAY_LONG[day]}
                    title={day === start && on ? `${WEEKDAY_LONG[day]}, the day it starts` : WEEKDAY_LONG[day]}
                    className={on ? "is-on" : ""}
                    onClick={() =>
                      set({ days: on ? repeat.days.filter((d) => d !== day) : [...repeat.days, day].sort() })
                    }
                  >
                    {WEEKDAY_SHORT[day].slice(0, 2)}
                  </button>
                );
              })}
            </div>
          )}
          <div className="calendar-repeat-ends">
            <label>
              <span>Ends</span>
              <select
                aria-label="Repeat ends"
                value={repeat.ends}
                onChange={(e) => set({ ends: e.target.value as RepeatForm["ends"] })}
              >
                <option value="never">Never</option>
                <option value="on">On a date</option>
                <option value="after">After a number of times</option>
              </select>
            </label>
            {repeat.ends === "on" && (
              <input
                type="date"
                aria-label="Repeat ends on"
                min={startDay}
                value={repeat.until}
                onChange={(e) => set({ until: e.target.value })}
              />
            )}
            {repeat.ends === "after" && (
              <label className="calendar-repeat-every">
                <input
                  type="number"
                  min={1}
                  max={730}
                  aria-label="Number of times"
                  value={repeat.count}
                  onChange={(e) => set({ count: Math.round(Number(e.target.value)) })}
                />
                <span>{repeat.count === 1 ? "time" : "times"}</span>
              </label>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export type SeriesScopeOption = "one" | "following" | "all";

/** Asks which occurrences a change to a repeating event covers, the way
 *  Google Calendar does: this event, this and following, or all events. */
export function SeriesScopeChoice({
  question,
  note,
  options,
  danger,
  onChoose,
  onCancel,
  cancelLabel,
}: {
  question: string;
  note?: string;
  options: SeriesScopeOption[];
  danger?: boolean;
  onChoose: (scope: SeriesScopeOption) => void;
  onCancel: () => void;
  cancelLabel: string;
}): React.ReactElement {
  const labels: Record<SeriesScopeOption, string> = {
    one: "This event",
    following: "This and following events",
    all: "All events",
  };
  return (
    <div className="calendar-confirm calendar-scope" role="alert">
      <span>
        {question}
        {note && <small>{note}</small>}
      </span>
      {options.map((option, i) => (
        <button
          key={option}
          type="button"
          autoFocus={i === 0}
          className={`calendar-button${danger ? " is-danger" : ""}`}
          onClick={() => onChoose(option)}
        >
          {labels[option]}
        </button>
      ))}
      <button type="button" className="calendar-button is-quiet" onClick={onCancel}>
        {cancelLabel}
      </button>
    </div>
  );
}
