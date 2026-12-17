import React from "react";
import { eventDuration } from "@mail/shared/src/lib/calendar";
import {
  scaledGapOffset,
  scaledGapPick,
  type ScaledSlot,
} from "@mail/shared/src/lib/calendarTimeline";
import { clock, fullDayLabel } from "./format";
import { scaleStyle, ScaleTicks } from "./CalendarZoom";

/** Drawn minutes a free row's own words take at its top. */
export const GAP_WORDS = 25;

/** Pixels per hour on the time scale, as the stylesheet sets it. */
function hourPixels(element: Element): number {
  return parseFloat(getComputedStyle(element).getPropertyValue("--calendar-hour")) || 72;
}

/** Free time between events on a day: one quiet line whatever its length,
 *  offered as a new event. On the time scale it is as tall as its minutes,
 *  so a click picks the time under the pointer, and the offer follows it. */
export function CalendarGap({
  day,
  start,
  end,
  slot,
  onCreate,
}: {
  day: string;
  start: number;
  end: number;
  slot?: ScaledSlot;
  onCreate: (slot: { start: number; end: number }) => void;
}): React.ReactElement {
  const free = eventDuration({ start, end });
  const [hover, setHover] = React.useState<{ start: number; top: number } | null>(null);
  const pick = (event: React.PointerEvent<HTMLButtonElement> | React.MouseEvent<HTMLButtonElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const hour = hourPixels(event.currentTarget);
    const skip = slot?.skip ?? 0;
    const range = scaledGapPick(start, end, ((event.clientY - box.top) / hour) * 60, skip);
    // Kept clear of the row's edges so the label never hangs outside it.
    const top = Math.min(
      Math.max((scaledGapOffset(start, end, range.start, skip) * hour) / 60, 12),
      box.height - 12,
    );
    return { range, top };
  };
  return (
    <button
      className={`calendar-gap${hover ? " is-picking" : ""}`}
      aria-label={`New event on ${fullDayLabel(day)} at ${clock.format(start)}, ${free} free`}
      style={scaleStyle(slot)}
      onPointerMove={
        slot
          ? (event) => {
              if (event.pointerType !== "mouse") return;
              const { range, top } = pick(event);
              if (hover?.start !== range.start) setHover({ start: range.start, top });
            }
          : undefined
      }
      onPointerLeave={slot ? () => setHover(null) : undefined}
      onClick={(event) => {
        // A pointer on the scale picks its time; a key press (detail 0)
        // keeps the stretch's start.
        onCreate(slot && event.detail > 0 ? pick(event).range : { start, end });
      }}
    >
      <ScaleTicks slot={slot} clearTop={GAP_WORDS} />
      <span className="calendar-event-time">{clock.format(start)}</span>
      <span className="calendar-gap-free">{free} free</span>
      {slot && hover ? (
        <span
          className="calendar-gap-add is-at"
          style={{ top: hover.top } as React.CSSProperties}
        >
          + {clock.format(hover.start)}
        </span>
      ) : (
        <span className="calendar-gap-add">+ New event</span>
      )}
    </button>
  );
}

/** Today's present moment, drawn between the events around it. */
export function CalendarNowLine({
  at,
  slot,
}: {
  at: number;
  slot?: ScaledSlot;
}): React.ReactElement {
  return (
    <div
      className="calendar-now-line"
      role="separator"
      aria-label={`Now, ${clock.format(at)}`}
      style={scaleStyle(slot)}
    >
      <ScaleTicks slot={slot} />
      <span>{clock.format(at)}</span>
    </div>
  );
}
