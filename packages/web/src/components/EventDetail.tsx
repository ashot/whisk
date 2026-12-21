import React, { useRef, useState } from "react";
import { EventMap, mappablePlace } from "./calendar/EventEmbeds";
import {
  editableEvent,
  eventRelative,
  locationLabel,
  meetingProvider,
  eventJoinUrl,
  safeCalendarUrl,
  writableCalendar,
} from "@mail/shared/src/lib/calendar";
import {
  calendarWriteFailure,
  canRespondToEvent,
  eventHasGuests,
  eventWhen,
  guestReplies,
  guestRepliesLine,
  sortedGuests,
} from "@mail/shared/src/lib/eventDetail";
import type {
  Calendar,
  CalendarEvent,
} from "@mail/shared/src/lib/calendarTypes";
import type { Account } from "../store/types";
import { mailStore } from "../store/mailStore";
import { eventWriteProblem } from "@mail/shared/src/lib/calendarLayout";
import { EventNotes } from "./EventNotes";
import { describeRecurrence } from "@mail/shared/src/lib/recurrence";
import { SeriesScopeChoice, type SeriesScopeOption } from "./RepeatFields";
import {
  CalendarDialog,
  CloseIcon,
  useCalendarConfirmationFocus,
} from "./CalendarDialog";

export function EventDetail({
  event,
  calendar,
  account,
  onClose,
  onEdit,
}: {
  event: CalendarEvent;
  calendar: Calendar;
  account: Account;
  onClose: () => void;
  onEdit: () => void;
}): React.ReactElement {
  // "delete" asks before deleting the event; "discard" before dropping a
  // create Google refused, which takes the event with it.
  const [confirm, setConfirm] = useState<"delete" | "discard" | null>(null);
  // A reply to a repeating invitation waits here for which events it covers.
  const [replyAsk, setReplyAsk] = useState<"accepted" | "tentative" | "declined" | null>(null);
  const repeating = !!event.recurring_event_id;
  const deleteButton = useRef<HTMLButtonElement>(null);
  useCalendarConfirmationFocus(confirm === "delete", deleteButton);
  const canEdit = editableEvent(event, calendar);
  const canRespond = canRespondToEvent(event, calendar);
  const join = eventJoinUrl(event);
  const relative = eventRelative(event);
  const locationUrl = safeCalendarUrl(event.location?.trim());
  const place = mappablePlace(event);
  const replies = guestRepliesLine(guestReplies(event.attendees));
  const guests = sortedGuests(event.attendees);
  const provider = safeCalendarUrl(event.html_link);
  const when = eventWhen(event);
  const problem = eventWriteProblem(event);
  // Google's error on a synced write, named and sorted into retry or discard.
  const failure =
    problem === "google" ? calendarWriteFailure(event.write_error, event) : null;
  // Every write lands here at once and queues for the server; the store
  // says where it went and marks the event if the server refuses it.
  const run = (
    action: "deleteEvent" | "rsvpEvent" | "retry" | "dismiss" | "discardChange",
    response?: "accepted" | "tentative" | "declined",
    scope: SeriesScopeOption = "one",
  ) => {
    const store = mailStore.getState();
    const target = {
      account_id: event.account_id,
      calendar_google_id: event.calendar_google_id,
      google_id: event.google_id,
    };
    if (action === "retry") store.retryEvent(event._id);
    else if (action === "dismiss") store.markEventWriteError(event._id, null);
    else if (action === "discardChange") {
      // Gives up on the change Google refused: an edit puts Google's copy
      // back, a create removes the event.
      store.discardCalendarWrite(target);
      if (failure?.what === "create") onClose();
    }
    else if (action === "rsvpEvent" && response)
      store.rsvpEvent({ ...target, response, scope: scope === "all" ? "all" : "one" });
    else if (action === "deleteEvent") {
      // A create the server refused never reached Google: drop it here.
      if (problem === "unsaved") store.discardEvent(event._id);
      else store.deleteEvent({ ...target, scope });
      onClose();
    }
  };
  return (
    <CalendarDialog
      title={event.summary || "Event details"}
      onDismiss={() => {
        if (confirm) setConfirm(null);
        else onClose();
      }}
    >
      <div className="calendar-detail">
        <header className="calendar-dialog-head">
          <span className="calendar-dialog-source">
            <i
              className="calendar-dot"
              style={{ backgroundColor: calendar.color || "var(--m-accent)" }}
            />
            {calendar.summary}
            {!writableCalendar(calendar) && <small>Read-only</small>}
          </span>
          <button
            className="calendar-icon-button"
            aria-label="Close event details"
            onClick={onClose}
          >
            <CloseIcon />
          </button>
        </header>
        <h2>{event.summary || "Untitled event"}</h2>
        <div className="calendar-detail-when">
          <p>{when.date}</p>
          <p>
            {when.time}
            {when.duration && <small>{when.duration}</small>}
            {relative && (
              <b
                className={`calendar-tag${relative.startsWith("Now") ? " is-now" : ""}`}
              >
                {relative}
              </b>
            )}
          </p>
        </div>
        {(event.recurring || repeating) && (
          <p className="calendar-detail-repeat">
            <RepeatIcon />
            {describeRecurrence(event.series)}
          </p>
        )}
        {event.pending_outbound && (
          <p className="calendar-pending" role="status">
            Changes queued for Google Calendar…
          </p>
        )}
        {problem && (
          <div className="calendar-error" role="alert">
            <p>
              {failure ? (
                <>
                  {failure.title}
                  {failure.detail && <small> {failure.detail}</small>}
                </>
              ) : (
                <>
                  {problem === "unsaved"
                    ? "This event wasn’t added to Google Calendar."
                    : "Your change wasn’t saved."}{" "}
                  <small>{event.write_error}</small>
                  {problem === "refused" && (
                    <small> The event is back the way it was.</small>
                  )}
                </>
              )}
            </p>
            {problem === "refused" && (
              <button className="calendar-button" onClick={() => run("dismiss")}>
                Dismiss
              </button>
            )}
            {(problem === "unsaved" || failure?.retryable) && (
              <button className="calendar-button" onClick={() => run("retry")}>
                {problem === "unsaved" ? "Retry" : "Retry changes"}
              </button>
            )}
            {failure && (
              <button
                className={`calendar-button is-danger${failure.retryable ? " is-quiet" : ""}`}
                onClick={() =>
                  failure.what === "create"
                    ? setConfirm("discard")
                    : run("discardChange")
                }
              >
                {failure.what === "create" ? "Discard event" : "Discard my change"}
              </button>
            )}
            {problem === "unsaved" && (
              <button
                className="calendar-button is-danger is-quiet"
                onClick={() => run("deleteEvent")}
              >
                Discard
              </button>
            )}
          </div>
        )}
        {join && (
          <div className="calendar-join-row">
            <a
              className="calendar-button is-primary calendar-join"
              href={join}
              target="_blank"
              rel="noreferrer"
            >
              Join {meetingProvider(join) ?? "meeting"}
              <span aria-hidden>↗</span>
            </a>
            <button
              className="calendar-button is-quiet"
              onClick={() =>
                void navigator.clipboard.writeText(join).then(
                  () => mailStore.getState().pushToast("Meeting link copied"),
                  () =>
                    mailStore
                      .getState()
                      .pushToast("Couldn’t copy the link", "error"),
                )
              }
            >
              Copy link
            </button>
          </div>
        )}
        {canRespond && (
          <section className="calendar-response" aria-label="Your response">
            <span>
              Going?
              {(!event.my_response || event.my_response === "needsAction") && (
                <b className="calendar-tag is-response">Reply needed</b>
              )}
            </span>
            <div className="calendar-segmented">
              {(
                [
                  ["accepted", "Yes"],
                  ["tentative", "Maybe"],
                  ["declined", "No"],
                ] as const
              ).map(([response, label]) => (
                <button
                  key={response}
                  className={
                    event.my_response === response ? "is-selected" : ""
                  }
                  aria-pressed={event.my_response === response}
                  onClick={() =>
                    repeating ? setReplyAsk(response) : run("rsvpEvent", response)
                  }
                >
                  {label}
                </button>
              ))}
            </div>
          </section>
        )}
        {replyAsk && (
          <SeriesScopeChoice
            question={`Reply ${{ accepted: "Yes", tentative: "Maybe", declined: "No" }[replyAsk]} to which events?`}
            options={["one", "all"]}
            onChoose={(scope) => {
              run("rsvpEvent", replyAsk, scope);
              setReplyAsk(null);
            }}
            onCancel={() => setReplyAsk(null)}
            cancelLabel="Cancel"
          />
        )}
        {event.location && locationUrl !== join && (
          <section className="calendar-detail-section">
            <h3>Location</h3>
            <p>
              {locationUrl ? (
                <a href={locationUrl} target="_blank" rel="noreferrer">
                  {locationLabel(event.location)} ↗
                </a>
              ) : (
                event.location
              )}
            </p>
            {place && <EventMap place={place} tall />}
          </section>
        )}
        {event.description && (
          <section className="calendar-detail-section">
            <h3>Notes</h3>
            <EventNotes text={event.description} />
          </section>
        )}
        {eventHasGuests(event.attendees) && (
          <section className="calendar-detail-section">
            <h3>
              {event.attendees.length}{" "}
              {event.attendees.length === 1 ? "guest" : "guests"}
              <span>{replies}</span>
            </h3>
            <ul className="calendar-guests">
              {guests.map((guest) => {
                const status = guest.response_status ?? "needsAction";
                return (
                  <li key={guest.email}>
                    <i
                      className={`calendar-rsvp-mark is-${status}`}
                      aria-hidden
                    />
                    <span title={guest.email}>
                      {guest.self ? "You" : guest.name || guest.email}
                      {guest.organizer && <small>Organizer</small>}
                      {guest.optional && <small>Optional</small>}
                    </span>
                    <span className={`calendar-rsvp is-${status}`}>
                      {(
                        {
                          accepted: "Yes",
                          declined: "No",
                          tentative: "Maybe",
                        } as Record<string, string>
                      )[status] ?? "Awaiting"}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
        <p className="calendar-detail-account">{account.email}</p>
        {confirm === "discard" ? (
          <div className="calendar-confirm" role="alert">
            <span>
              Discard this event? Google Calendar never added it, so it goes
              from here too.
            </span>
            <button
              className="calendar-button is-danger"
              onClick={() => run("discardChange")}
            >
              Discard event
            </button>
            <button
              className="calendar-button"
              autoFocus
              onClick={() => setConfirm(null)}
            >
              Keep event
            </button>
          </div>
        ) : confirm && repeating && problem !== "unsaved" ? (
          <SeriesScopeChoice
            question="Delete which events?"
            note={
              account.provider === "demo"
                ? "Demo only. Nothing changes in Google Calendar."
                : eventHasGuests(event.attendees)
                  ? "Google Calendar will tell the guests."
                  : undefined
            }
            options={["one", "following", "all"]}
            danger
            onChoose={(scope) => run("deleteEvent", undefined, scope)}
            onCancel={() => setConfirm(null)}
            cancelLabel="Keep events"
          />
        ) : confirm ? (
          <div className="calendar-confirm" role="alert">
            <span>
              {account.provider === "demo"
                ? "Delete this demo event?"
                : "Delete this event? Google Calendar will notify its guests."}
            </span>
            <button
              className="calendar-button is-danger"
              onClick={() => run("deleteEvent")}
            >
              Delete event
            </button>
            <button
              className="calendar-button"
              autoFocus
              onClick={() => setConfirm(null)}
            >
              Keep event
            </button>
          </div>
        ) : provider || canEdit ? (
          <footer className="calendar-detail-actions">
            {provider && (
              <a href={provider} target="_blank" rel="noreferrer">
                Open in Google Calendar ↗
              </a>
            )}
            {canEdit && (
              <div>
                <button
                  className="calendar-button"
                  onClick={onEdit}
                >
                  Edit event
                </button>
                <button
                  ref={deleteButton}
                  className="calendar-button is-danger is-quiet"
                  onClick={() => setConfirm("delete")}
                >
                  Delete…
                </button>
              </div>
            )}
          </footer>
        ) : null}

      </div>
    </CalendarDialog>
  );
}

function RepeatIcon(): React.ReactElement {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden>
      <path
        d="M2.5 7a5 5 0 0 1 8.9-3.1M13.5 9a5 5 0 0 1-8.9 3.1M11.5 1.5v2.6H8.9M4.5 14.5v-2.6h2.6"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
