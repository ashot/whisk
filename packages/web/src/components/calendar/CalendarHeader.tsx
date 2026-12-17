import React, { useRef } from "react";
import { addCalendarDays } from "@mail/shared/src/lib/calendar";
import { NavButton } from "../MobileNav";
import { Chevron } from "./Chevron";
import { monthLabel } from "./format";

type Props = {
  anchor: string;
  today: string;
  minimum: string;
  maximum: string;
  canCreate: boolean;
  newButton: React.Ref<HTMLButtonElement>;
  onNavigate: (day: string) => void;
  onCreate: () => void;
};

/** Month title, day stepper, go to date, and New event. */
export function CalendarHeader({
  anchor,
  today,
  minimum,
  maximum,
  canCreate,
  newButton,
  onNavigate,
  onCreate,
}: Props): React.ReactElement {
  const dateInput = useRef<HTMLInputElement>(null);
  return (
    <header className="calendar-header">
      <NavButton />
      <h1>{monthLabel(anchor)}</h1>
      <div className="calendar-header-actions">
        <div className="calendar-stepper" role="group" aria-label="Days">
          <button
            className="calendar-icon-button"
            aria-label="Previous day"
            title="Previous day ([)"
            disabled={anchor <= minimum}
            onClick={() => onNavigate(addCalendarDays(anchor, -1))}
          >
            <Chevron left />
          </button>
          <button
            className={`calendar-button${anchor === today ? " is-current" : ""}`}
            title="Today (t)"
            onClick={() => onNavigate(today)}
          >
            Today
          </button>
          <button
            className="calendar-icon-button"
            aria-label="Next day"
            title="Next day (])"
            disabled={anchor >= maximum}
            onClick={() => onNavigate(addCalendarDays(anchor, 1))}
          >
            <Chevron />
          </button>
        </div>
        <span className="calendar-date-jump">
          <button
            className="calendar-icon-button"
            aria-label="Go to date"
            title="Go to date"
            onClick={() => {
              try {
                dateInput.current?.showPicker();
              } catch {
                dateInput.current?.focus();
              }
            }}
          >
            <svg viewBox="0 0 24 24" aria-hidden>
              <rect x="4" y="5.5" width="16" height="14" rx="2" />
              <path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" />
            </svg>
          </button>
          <input
            ref={dateInput}
            type="date"
            tabIndex={-1}
            aria-hidden
            min={minimum}
            max={maximum}
            value={anchor}
            onChange={(e) => e.target.value && onNavigate(e.target.value)}
          />
        </span>
        <button
          ref={newButton}
          className="calendar-button is-primary"
          disabled={!canCreate}
          title={
            canCreate ? "New event (n)" : "Connect a writable calendar to create events"
          }
          onClick={onCreate}
        >
          New event
        </button>
      </div>
    </header>
  );
}
