import React from "react";
import {
  addCalendarDays,
  eventDuration,
  eventJoinUrl,
  eventTimeLabel,
  locationLabel,
} from "@mail/shared/src/lib/calendar";
import { eventWriteProblem } from "@mail/shared/src/lib/calendarLayout";
import type { AgendaEventFacts, ScaledSlot } from "@mail/shared/src/lib/calendarTimeline";
import { dayRangeLabel } from "./format";
import { scaleStyle, ScaleTicks } from "./CalendarZoom";
import type {
  Calendar as CalendarRow,
  CalendarEvent,
} from "@mail/shared/src/lib/calendarTypes";

type Props = {
  event: CalendarEvent;
  facts: AgendaEventFacts;
  day: string;
  now: number;
  calendar: CalendarRow;
  /** The account's email, when the calendar's name alone is ambiguous. */
  owner?: string;
  /** Where it sits on the hour scale, in the time-scaled view. */
  slot?: ScaledSlot;
  onOpen: (event: CalendarEvent) => void;
};

/** One event on one day: time, title, status tags, where, and Join. */
export function CalendarEventRow({
  event,
  facts,
  day,
  now,
  calendar,
  owner,
  slot,
  onOpen,
}: Props): React.ReactElement {
  const { live, past, declined, span, dayOfSpan, continues, minutes, response } = facts;
  const join = eventJoinUrl(event);
  const spans = event.all_day && span > 1;
  return (
    <article
      className={[
        "calendar-event",
        event.all_day && "is-all-day",
        spans && "is-span",
        spans && dayOfSpan > 1 && "is-continued",
        spans && dayOfSpan < span && "is-continuing",
        past && "is-past",
        live && "is-live",
        // On the hour scale a short event is too short for two lines.
        slot && slot.span < 45 && "is-brief",
        // Two lines fit under an hour only when packed close.
        slot && slot.span < 60 && "is-snug",
        // Side by side with others, a card gives up its time column.
        slot && slot.columns > 1 && "is-columned",
        declined && "is-declined",
        event.my_response === "tentative" && "is-tentative",
        event.my_response === "needsAction" && "is-unanswered",
      ]
        .filter(Boolean)
        .join(" ")}
      style={{
        ["--calendar-color" as string]: calendar.color || "var(--m-accent)",
        ["--minutes" as string]: minutes,
        ...scaleStyle(slot),
      }}
    >
      <ScaleTicks slot={slot} />
      <button
        className="calendar-event-open"
        data-event-id={event._id}
        onClick={() => onOpen(event)}
      >
        <span className="calendar-event-time">
          {spans ? (
            <>
              Day {dayOfSpan} of {span}
              <SpanPips span={span} day={dayOfSpan} />
            </>
          ) : event.all_day ? (
            "All day"
          ) : (
            <>
              {eventTimeLabel(event, day)}
              <small>{eventDuration(event)}</small>
            </>
          )}
        </span>
        <span className="calendar-event-content">
          <span className="calendar-event-title">
            {event.summary || "Untitled event"}
          </span>
          {spans && (
            <span className="calendar-event-span">
              {dayRangeLabel(
                addCalendarDays(day, 1 - dayOfSpan),
                addCalendarDays(day, span - dayOfSpan),
              )}
              {dayOfSpan === span ? " · last day" : ""}
            </span>
          )}
          <span className="calendar-event-meta">
            {live && (
              <b className="calendar-tag is-now">
                Now
                <span className="calendar-tag-more">
                  {" "}· {eventDuration({ start: now, end: event.end })} left
                </span>
              </b>
            )}
            {response && <b className="calendar-tag is-response">{response}</b>}
            {continues && <b className="calendar-tag">Continues</b>}
            <span className="calendar-event-where">
              {[calendar.summary, owner, locationLabel(event.location)]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </span>
          {event.write_error ? (
            <small className="calendar-event-error">
              {eventWriteProblem(event) === "refused"
                ? "Change not saved"
                : "Not synced · open to retry"}
            </small>
          ) : event.pending_outbound ? (
            <small className="calendar-pending">Waiting to sync</small>
          ) : null}
        </span>
      </button>
      {join && facts.joinable && (
        <a className="calendar-inline-join" href={join} target="_blank" rel="noreferrer">
          Join
        </a>
      )}
    </article>
  );
}

/** Where this day falls in a multi-day event: one segment per day, the days
 *  so far filled. Long spans draw as one bar filled to the day. */
function SpanPips({ span, day }: { span: number; day: number }): React.ReactElement {
  if (span > 14)
    return (
      <span className="calendar-span is-bar" aria-hidden>
        <i style={{ width: `${(day / span) * 100}%` }} />
      </span>
    );
  return (
    <span className="calendar-span" aria-hidden>
      {Array.from({ length: span }, (_, index) => (
        <i key={index} className={index + 1 === day ? "is-day" : index < day ? "is-done" : undefined} />
      ))}
    </span>
  );
}
