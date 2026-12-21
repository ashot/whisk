import React, { useEffect, useRef, useState } from "react";
import { calendarKey, eventDuration } from "@mail/shared/src/lib/calendar";
import type {
  Calendar,
  CalendarEvent,
  CalendarEventInput,
} from "@mail/shared/src/lib/calendarTypes";
import type { Account } from "../store/types";
import { mailStore, newEventClientId } from "../store/mailStore";
import {
  calendarFormSchedule,
  eventFormSubmission,
  eventFormValues,
  formLength,
  moveFormStart,
  setFormAllDay,
} from "@mail/shared/src/lib/calendarForm";
import { unsavedEvent } from "@mail/shared/src/lib/calendarLayout";
import { moveRepeatDays } from "@mail/shared/src/lib/calendarRepeat";
import { RepeatFields, SeriesScopeChoice, type SeriesScopeOption } from "./RepeatFields";
import {
  CalendarDialog,
  CloseIcon,
  useCalendarConfirmationFocus,
} from "./CalendarDialog";
import { DateField, TimeField } from "./calendar/DateTimeFields";

type Props = {
  calendars: Calendar[];
  accounts: Record<string, Account>;
  start: number;
  end: number;
  event?: CalendarEvent;
  onClose: () => void;
  onSaved?: (payload: CalendarEventInput) => void;
};

export function EventComposer({
  calendars,
  accounts,
  start,
  end,
  event,
  onClose,
  onSaved,
}: Props): React.ReactElement {
  const [initial] = useState(() =>
    eventFormValues(start, end, event, calendars),
  );
  const [form, setForm] = useState(initial);
  const [error, setError] = useState("");
  const [discard, setDiscard] = useState(false);
  // A save of a repeating event waits here for which events it covers.
  const [scopeAsk, setScopeAsk] = useState<{ ruleChanged: boolean } | null>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  useCalendarConfirmationFocus(discard, titleRef);
  const busyRef = useRef(false);
  const clientId = useRef(newEventClientId());
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);
  const preview = calendarFormSchedule(form, initial, event);
  const length =
    !form.allDay && preview.end > preview.start ? eventDuration(preview) : null;
  // The last complete length, so typing through a half-filled start time
  // still carries the end along.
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
  const field = <K extends keyof typeof form>(
    key: K,
    value: (typeof form)[K],
  ) => {
    setForm((current) => ({ ...current, [key]: value }));
    setError("");
  };
  const dismiss = () => {
    if (busyRef.current) return;
    if (dirty) setDiscard((value) => !value);
    else onClose();
  };
  useEffect(() => {
    if (!dirty) return;
    const guard = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [dirty]);
  const submit = (submission: React.FormEvent | null, scope?: SeriesScopeOption) => {
    submission?.preventDefault();
    if (busyRef.current) return;
    const result = eventFormSubmission(
      form,
      initial,
      calendars.filter((calendar) => accounts[calendar.account_id]),
      event,
    );
    if (!result.ok) {
      setError(result.error);
      return;
    }
    const changed = Object.keys(result.patch).length > 0 || result.recurrence !== undefined;
    // A repeating event asks which events the change covers before it goes.
    if (event?.recurring_event_id && changed && !scope) {
      setScopeAsk({ ruleChanged: result.recurrence !== undefined });
      return;
    }
    busyRef.current = true;
    // Saved here at once and queued for the server: the store shows the
    // change, says where it went, and marks the event if the server refuses.
    const store = mailStore.getState();
    const target = event && {
      account_id: event.account_id,
      calendar_google_id: event.calendar_google_id,
      google_id: event.google_id,
    };
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (event && unsavedEvent(event)) {
      // Google refused to create it, so there is no row to update: the edit
      // goes out as the create (calendarOpenId follows a new client id).
      store.resendLocalEvent(event._id, result.patch);
    } else if (target && scope && scope !== "one") {
      store.updateEvent({
        ...target,
        patch: { ...result.patch, ...(result.recurrence !== undefined ? { recurrence: result.recurrence } : {}) },
        scope,
        client_id: clientId.current,
        time_zone: timeZone,
      });
    } else if (target && result.recurrence) {
      // A one-off event starts repeating.
      store.updateEvent({ ...target, patch: { ...result.patch, recurrence: result.recurrence }, client_id: clientId.current, time_zone: timeZone });
    } else if (target) {
      if (Object.keys(result.patch).length) store.updateEvent({ ...target, patch: result.patch });
    } else store.createEvent({ ...result.payload, client_id: clientId.current });
    onSaved?.(result.payload);
    onClose();
  };
  return (
    <CalendarDialog
      title={event ? "Edit event" : "New event"}
      onDismiss={dismiss}
    >
      <form
        className="calendar-form"
        onSubmit={(e) => submit(e)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            e.currentTarget.requestSubmit();
          }
        }}
      >
        <header className="calendar-dialog-head">
          <span className="calendar-dialog-source">
            {event?.recurring_event_id
              ? "Edit repeating event"
              : event
                ? "Edit event"
                : "New event"}
          </span>
          <button
            type="button"
            className="calendar-icon-button"
            aria-label="Close event form"
            onClick={dismiss}
          >
            <CloseIcon />
          </button>
        </header>
        <fieldset>
          <label className="calendar-title-label">
            <span className="calendar-sr">Event title</span>
            <input
              ref={titleRef}
              autoFocus
              className="calendar-title-input"
              placeholder="What’s happening?"
              aria-label="Event title"
              required
              maxLength={500}
              value={form.title}
              onChange={(e) => field("title", e.target.value)}
            />
          </label>
          <div className="calendar-row">
            <label className="calendar-field">
              <span>Calendar</span>
              <select
                aria-label="Calendar"
                disabled={!!event}
                value={form.calendar}
                onChange={(e) => field("calendar", e.target.value)}
              >
                {calendars.map((row) => (
                  <option
                    key={row._id}
                    value={calendarKey(row.account_id, row.google_id)}
                  >
                    {row.summary} · {accounts[row.account_id]?.email}
                  </option>
                ))}
              </select>
            </label>
            <label className="calendar-check">
              <input
                type="checkbox"
                checked={form.allDay}
                onChange={(e) => {
                  const on = e.target.checked;
                  setForm((current) => setFormAllDay(current, on));
                  setError("");
                }}
              />
              All day
            </label>
          </div>
          <div
            className={`calendar-time-fields${form.allDay ? " is-all-day" : ""}`}
          >
            <DateField
              label="Starts"
              value={form.startDay}
              onChange={(startDay) => {
                setForm((current) => ({
                  ...moveFormStart(current, { startDay }, lastLength.current),
                  repeat: moveRepeatDays(current.repeat, current.startDay, startDay),
                }));
                setError("");
              }}
            />
            {!form.allDay && (
              <TimeField
                label="Start time"
                value={form.startTime}
                onChange={(startTime) => {
                  setForm((current) =>
                    moveFormStart(
                      current,
                      { startDay: current.startDay, startTime },
                      lastLength.current,
                    ),
                  );
                  setError("");
                }}
              />
            )}
            <DateField
              label={form.allDay ? "Last day" : "Ends"}
              hint={length && <small>{length}</small>}
              value={form.endDay}
              min={form.startDay}
              onChange={(endDay) => field("endDay", endDay)}
            />
            {!form.allDay && (
              <TimeField
                label="End time"
                value={form.endTime}
                after={{ day: form.startDay, time: form.startTime }}
                day={form.endDay}
                onChange={(endTime) => field("endTime", endTime)}
              />
            )}
          </div>
          <p className="calendar-field-note">
            {form.allDay
              ? "Includes the last day you choose."
              : `Times in ${Intl.DateTimeFormat().resolvedOptions().timeZone.replaceAll("_", " ")}.`}
          </p>
          <RepeatFields
            repeat={form.repeat}
            startDay={form.startDay}
            onChange={(repeat) => field("repeat", repeat)}
          />
          <label className="calendar-field">
            <span>
              Guests <small>optional</small>
            </span>
            <input
              aria-label="Guest email addresses"
              placeholder="name@example.com, name@example.com"
              value={form.guests}
              onChange={(e) => field("guests", e.target.value)}
            />
          </label>
          <label className="calendar-field">
            <span>
              Location or meeting link <small>optional</small>
            </span>
            <input
              maxLength={1000}
              value={form.location}
              placeholder="A place, or paste a meeting link"
              onChange={(e) => field("location", e.target.value)}
            />
          </label>
          <label className="calendar-field">
            <span>
              Notes <small>optional</small>
            </span>
            <textarea
              rows={3}
              maxLength={20000}
              value={form.notes}
              placeholder="Anything worth knowing beforehand"
              onChange={(e) => field("notes", e.target.value)}
            />
          </label>
        </fieldset>
        {error && (
          <p className="calendar-error" role="alert">
            {error}
          </p>
        )}
        {discard && (
          <div className="calendar-confirm" role="alert">
            <span>Discard your unsaved changes?</span>
            <button
              type="button"
              className="calendar-button is-danger"
              onClick={onClose}
            >
              Discard changes
            </button>
            <button
              type="button"
              className="calendar-button"
              autoFocus
              onClick={() => setDiscard(false)}
            >
              Keep editing
            </button>
          </div>
        )}
        {scopeAsk && (
          <SeriesScopeChoice
            question="Save changes to which events?"
            note={
              scopeAsk.ruleChanged
                ? "A new repeat rule changes the series from this event on, or all of it."
                : undefined
            }
            options={scopeAsk.ruleChanged ? ["following", "all"] : ["one", "following", "all"]}
            onChoose={(scope) => {
              setScopeAsk(null);
              submit(null, scope);
            }}
            onCancel={() => setScopeAsk(null)}
            cancelLabel="Keep editing"
          />
        )}
        <footer className="calendar-form-foot">
          <span>
            {accounts[
              calendars.find(
                (row) =>
                  calendarKey(row.account_id, row.google_id) === form.calendar,
              )?.account_id ?? ""
            ]?.provider === "demo"
              ? "Demo only. No invitations are sent."
              : form.guests.trim()
                ? "Google Calendar will notify your guests."
                : "Saved to your Google Calendar."}
          </span>
          <button
            className="calendar-button is-primary"
            type="submit"
          >
            {event ? "Save changes" : "Create event"}
            <kbd aria-hidden>⌘↵</kbd>
          </button>
        </footer>
      </form>
    </CalendarDialog>
  );
}
