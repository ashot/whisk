import React from "react";
import { CALENDAR_ZOOMS, type CalendarZoom } from "@mail/shared/src/lib/calendarTypes";
import type { ScaledSlot } from "@mail/shared/src/lib/calendarTimeline";
import { hourLabel } from "./format";

export const ZOOM_LABELS: Record<CalendarZoom, string> = {
  compact: "Compact",
  comfortable: "Comfortable",
  scaled: "Time scaled",
};

/** The next density in `direction`, or the same one at either end. */
export function stepZoom(zoom: CalendarZoom, direction: -1 | 1): CalendarZoom {
  const index = CALENDAR_ZOOMS.indexOf(zoom) + direction;
  return CALENDAR_ZOOMS[Math.max(0, Math.min(CALENDAR_ZOOMS.length - 1, index))];
}

const ICONS: Record<CalendarZoom, React.ReactElement> = {
  // Tight one-line rows.
  compact: (
    <svg viewBox="0 0 18 18" aria-hidden>
      <path d="M3 4.5h12M3 7.5h12M3 10.5h12M3 13.5h12" />
    </svg>
  ),
  // Two roomy rows.
  comfortable: (
    <svg viewBox="0 0 18 18" aria-hidden>
      <rect x="3" y="3.5" width="12" height="4.5" rx="1.2" />
      <rect x="3" y="10" width="12" height="4.5" rx="1.2" />
    </svg>
  ),
  // Rows of different lengths beside an hour ruler.
  scaled: (
    <svg viewBox="0 0 18 18" aria-hidden>
      <path d="M3 3v12M3 3h1.6M3 9h1.6M3 15h1.6" />
      <rect x="7" y="3.5" width="8" height="7" rx="1.2" />
      <rect x="7" y="12" width="8" height="2.5" rx="1" />
    </svg>
  ),
};

/** Three densities as one small segmented control. */
export function CalendarZoomControl({
  zoom,
  onChange,
}: {
  zoom: CalendarZoom;
  onChange: (zoom: CalendarZoom) => void;
}): React.ReactElement {
  return (
    <div className="calendar-zoom" role="group" aria-label="Timeline density">
      {CALENDAR_ZOOMS.map((option) => (
        <button
          key={option}
          aria-pressed={option === zoom}
          aria-label={ZOOM_LABELS[option]}
          title={`${ZOOM_LABELS[option]} (- and =)`}
          className={option === zoom ? "is-selected" : undefined}
          onClick={() => onChange(option)}
        >
          {ICONS[option]}
        </button>
      ))}
    </div>
  );
}

/** The vars a time-scaled entry sizes itself by. */
export function scaleStyle(slot: ScaledSlot | undefined): React.CSSProperties | undefined {
  if (!slot) return undefined;
  const style: Record<string, number> = { "--lead": slot.lead, "--span": slot.span };
  if (slot.at !== null)
    Object.assign(style, { "--at": slot.at, "--column": slot.column, "--columns": slot.columns });
  return style as React.CSSProperties;
}

/** Where a mark sits on its entry: minutes above its top, or a fraction of
 *  the way down it. */
function markStyle(mark: { above: number | null; fraction: number | null }): React.CSSProperties {
  return mark.above !== null
    ? { top: `calc(${-mark.above} * var(--calendar-hour) / 60)` }
    : ({ ["--tick-at" as string]: mark.fraction } as React.CSSProperties);
}

/** Hour marks on the spine for one time-scaled entry: in the free time
 *  above it, or down its length. */
export function ScaleTicks({
  slot,
  clearTop = 0,
}: {
  slot: ScaledSlot | undefined;
  /** Drawn minutes at the entry's top where its own words sit: an hour
   *  there keeps its notch but runs no rule across them. */
  clearTop?: number;
}): React.ReactElement | null {
  if (!slot || (!slot.ticks.length && !slot.folds.length && slot.now === null)) return null;
  return (
    <>
      {slot.now !== null && (
        <span
          className="calendar-tick is-now"
          aria-hidden
          style={{ ["--tick-at" as string]: slot.now } as React.CSSProperties}
        />
      )}
      {slot.ticks.map((tick) => (
        <span
          key={tick.at}
          className={`calendar-tick${tick.free && !(tick.fraction !== null && tick.fraction * slot.span < clearTop) ? " is-free" : ""}`}
          aria-hidden
          style={markStyle(tick)}
        >
          <span>{hourLabel.format(tick.at)}</span>
        </span>
      ))}
      {/* A long free stretch cut short: a break across the spine. */}
      {slot.folds.map((fold) => (
        <span
          key={`fold-${fold.above ?? fold.fraction}`}
          className="calendar-tick is-fold"
          aria-hidden
          style={markStyle(fold)}
        />
      ))}
    </>
  );
}
