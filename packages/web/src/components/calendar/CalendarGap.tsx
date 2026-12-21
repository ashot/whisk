import React from "react";
import { eventDuration } from "@mail/shared/src/lib/calendar";
import { clock, fullDayLabel } from "./format";

/** Free time between events on a day: one quiet line whatever its length,
 *  offered as a new event. */
export function CalendarGap({
  day,
  start,
  end,
  onCreate,
}: {
  day: string;
  start: number;
  end: number;
  onCreate: (slot: { start: number; end: number }) => void;
}): React.ReactElement {
  const free = eventDuration({ start, end });
  return (
    <button
      className="calendar-gap"
      aria-label={`New event on ${fullDayLabel(day)} at ${clock.format(start)}, ${free} free`}
      onClick={() => onCreate({ start, end })}
    >
      <span className="calendar-event-time">{clock.format(start)}</span>
      <span className="calendar-gap-free">{free} free</span>
      <span className="calendar-gap-add">+ New event</span>
    </button>
  );
}

/** Today's present moment, drawn between the events around it. */
export function CalendarNowLine({ at }: { at: number }): React.ReactElement {
  return (
    <div className="calendar-now-line" role="separator" aria-label={`Now, ${clock.format(at)}`}>
      <span>{clock.format(at)}</span>
    </div>
  );
}
