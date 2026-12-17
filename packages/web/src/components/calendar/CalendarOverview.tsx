import React from "react";
import { eventDuration } from "@mail/shared/src/lib/calendar";
import {
  DAY_PART_STARTS,
  type OverviewDay,
  type OverviewStrip,
} from "@mail/shared/src/lib/calendarTimeline";
import {
  dayRangeLabel,
  fullDayLabel,
  monthShortLabel,
  weekdayInitial,
  weekdayLabel,
} from "./format";

type Props = {
  strip: OverviewStrip;
  /** The first and last day the feed shows on screen right now. */
  inView: { first: string; last: string } | null;
  minimum: string;
  maximum: string;
  onPick: (day: string) => void;
};

/** Two weeks at a glance under the toolbar: each day's date and a bar of
 *  when it is booked, weekends shaded, today marked, and the days the feed
 *  shows underlined. A day takes the feed to it. */
export function CalendarOverview({
  strip,
  inView,
  minimum,
  maximum,
  onPick,
}: Props): React.ReactElement {
  const { days, from, to } = strip;
  const isInView = (day: string) => !!inView && day >= inView.first && day <= inView.last;
  const enabled = (day: string) => day >= minimum && day <= maximum;
  // One tab stop for the strip (arrows move within it): today when it is
  // shown, else the first day in view, else the first day.
  const stop =
    days.find((entry) => entry.isToday && enabled(entry.day))?.day ??
    days.find((entry) => isInView(entry.day) && enabled(entry.day))?.day ??
    days.find((entry) => enabled(entry.day))?.day;
  const weeks = [days.slice(0, 7), days.slice(7)].filter((week) => week.length);
  const onKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, Home: -Infinity, End: Infinity }[event.key];
    if (step === undefined) return;
    const buttons = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"),
    );
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (index < 0) return;
    event.preventDefault();
    buttons[Math.max(0, Math.min(buttons.length - 1, index + step))]?.focus();
  };
  return (
    <nav className="calendar-overview" aria-label="Two weeks" onKeyDown={onKeyDown}>
      {weeks.map((week) => (
        <div
          key={week[0].day}
          className="calendar-overview-week"
          role="group"
          aria-label={dayRangeLabel(week[0].day, week.at(-1)!.day)}
        >
          {week.map((entry) => (
            <OverviewCell
              key={entry.day}
              entry={entry}
              from={from}
              to={to}
              inView={isInView(entry.day)}
              disabled={!enabled(entry.day)}
              tabbable={entry.day === stop}
              onPick={onPick}
            />
          ))}
        </div>
      ))}
    </nav>
  );
}

function OverviewCell({
  entry,
  from,
  to,
  inView,
  disabled,
  tabbable,
  onPick,
}: {
  entry: OverviewDay;
  from: number;
  to: number;
  inView: boolean;
  disabled: boolean;
  tabbable: boolean;
  onPick: (day: string) => void;
}): React.ReactElement {
  const { day, isToday, isPast, weekend, booked, spans, allDay } = entry;
  const date = Number(day.slice(8));
  const label = describeDay(entry);
  const width = to - from;
  return (
    <button
      type="button"
      className={`calendar-overview-day${isToday ? " is-today" : ""}${isPast ? " is-past" : ""}${weekend ? " is-weekend" : ""}${inView ? " is-in-view" : ""}`}
      aria-label={label}
      aria-current={isToday ? "date" : undefined}
      title={label}
      disabled={disabled}
      tabIndex={tabbable ? 0 : -1}
      onClick={() => onPick(day)}
    >
      <span className="calendar-overview-weekday" aria-hidden>
        <span className="calendar-wide">{weekdayLabel(day)}</span>
        <span className="calendar-narrow">{weekdayInitial(day)}</span>
        {allDay > 0 && <i className="calendar-overview-all-day" />}
      </span>
      <span className="calendar-overview-date" aria-hidden>
        {date === 1 && <span className="calendar-wide">{monthShortLabel(day)} </span>}
        {date}
      </span>
      <span className={`calendar-overview-bar${booked ? "" : " is-free"}`} aria-hidden>
        {spans.map((span) => {
          const start = Math.max(from, Math.min(to, span.start));
          const end = Math.max(from, Math.min(to, span.end));
          if (end <= start) return null;
          return (
            <i
              key={span.start}
              style={{
                left: `${((start - from) / width) * 100}%`,
                width: `${((end - start) / width) * 100}%`,
              }}
            />
          );
        })}
        {/* Noon and 5 PM split the bar into morning, afternoon and evening. */}
        {[DAY_PART_STARTS.afternoon, DAY_PART_STARTS.evening].map((minute) => (
          <b key={minute} style={{ left: `${((minute - from) / width) * 100}%` }} />
        ))}
      </span>
    </button>
  );
}

/** What a screen reader hears for a day: "Wednesday, December 16, 2026,
 *  today, 9h busy, 1 all-day event". */
function describeDay({ day, isToday, booked, allDay }: OverviewDay): string {
  return [
    fullDayLabel(day),
    isToday && "today",
    booked > 0 ? `${eventDuration({ start: 0, end: booked * 60_000 })} busy` : "nothing booked",
    allDay > 0 && `${allDay} all-day event${allDay === 1 ? "" : "s"}`,
  ]
    .filter(Boolean)
    .join(", ");
}
