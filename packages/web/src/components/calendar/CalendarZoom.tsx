import React from "react";
import { CALENDAR_ZOOMS, type CalendarZoom } from "@mail/shared/src/lib/calendarTypes";

export const ZOOM_LABELS: Record<CalendarZoom, string> = {
  compact: "List",
  comfortable: "Feed",
  scaled: "Timeline",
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
