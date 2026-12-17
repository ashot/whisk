import React from "react";
import { eventDuration } from "@mail/shared/src/lib/calendar";
import { eventCalendar, type CalendarView } from "@mail/shared/src/lib/calendarLayout";
import {
  agendaScale,
  DAY_PART_LABELS,
  foldDeclined,
  type AgendaBlock,
  type AgendaDay,
  type AgendaEntry,
  type AgendaEventEntry,
  type AgendaWeek,
  type ScaledSlot,
} from "@mail/shared/src/lib/calendarTimeline";
import type { CalendarEvent, CalendarZoom } from "@mail/shared/src/lib/calendarTypes";
import type { Account } from "../../store/types";
import { CalendarEventRow } from "./CalendarEventRow";
import { CalendarGap, CalendarNowLine, GAP_WORDS } from "./CalendarGap";
import { scaleStyle, ScaleTicks } from "./CalendarZoom";
import {
  clock,
  dayRangeLabel,
  fullDayLabel,
  monthLabel,
  weekdayLabel,
  weekdayRangeLabel,
} from "./format";

export type DayContext = {
  view: Pick<CalendarView, "byKey">;
  /** Calendar names shown more than once, which need the account's email. */
  sharedNames: Set<string>;
  accounts: Record<string, Account>;
  today: string;
  now: number;
  canCreate: boolean;
  zoom: CalendarZoom;
  onCreate: (day: string, slot?: { start: number; end: number }) => void;
  onOpen: (event: CalendarEvent) => void;
};

/** One block of the timeline: a day, or a folded run of empty days, under
 *  a month heading when it starts a new month and a week line when it starts
 *  a new week. */
export function CalendarBlock({
  block,
  context,
}: {
  block: AgendaBlock;
  context: DayContext;
}): React.ReactElement {
  const { day } = block;
  return (
    <>
      {block.newMonth && (
        <h2 className="calendar-month">
          {monthLabel(day, day.slice(0, 4) !== context.today.slice(0, 4))}
        </h2>
      )}
      {block.week && <CalendarWeek week={block.week} />}
      {block.kind === "quiet" ? (
        <CalendarQuietDays
          day={day}
          last={block.last}
          isPast={block.isPast}
          weekend={block.weekend}
          canCreate={context.canCreate}
          onCreate={context.onCreate}
        />
      ) : (
        <CalendarDay layout={block.layout} context={context} />
      )}
    </>
  );
}

const RELATIVE_WEEK = { this: "This week", next: "Next week", last: "Last week" };

/** The line above a week's first day: which week, its dates, and how much
 *  of it is booked. */
function CalendarWeek({ week }: { week: AgendaWeek }): React.ReactElement {
  const range = dayRangeLabel(week.start, week.end);
  const name = week.relative ? RELATIVE_WEEK[week.relative] : null;
  const busy =
    week.booked > 0 ? `${eventDuration({ start: 0, end: week.booked * 60_000 })} busy` : null;
  return (
    <h3 className="calendar-week">
      {name && <span className="calendar-week-name">{name}</span>}
      <span className="calendar-week-range">{range}</span>
      {busy && (
        <small className="calendar-week-busy" title="Time booked in timed events this week">
          {busy}
        </small>
      )}
    </h3>
  );
}

/** Two or more empty days in a row, folded into one quiet line. */
function CalendarQuietDays({
  day,
  last,
  isPast,
  weekend,
  canCreate,
  onCreate,
}: {
  day: string;
  last: string;
  isPast: boolean;
  weekend: boolean;
  canCreate: boolean;
  onCreate: (day: string) => void;
}): React.ReactElement {
  const days = weekdayRangeLabel(day, last);
  return (
    <section
      className={`calendar-day is-quiet${isPast ? " is-past" : ""}${weekend ? " is-weekend" : ""}`}
      data-day={day}
      data-last={last}
      aria-label={`${fullDayLabel(day)} to ${fullDayLabel(last)}, nothing scheduled`}
    >
      <header className="calendar-day-heading">
        <strong>
          {Number(day.slice(8))}–{Number(last.slice(8))}
        </strong>
        <span className="calendar-wide">{days}</span>
      </header>
      <div className="calendar-day-body">
        {canCreate ? (
          <button
            className="calendar-gap"
            aria-label={`New event on ${fullDayLabel(day)}`}
            onClick={() => onCreate(day)}
          >
            <span className="calendar-gap-free">
              <span className="calendar-narrow">{days} · </span>Nothing scheduled
            </span>
            <span className="calendar-gap-add">+ New event</span>
          </button>
        ) : (
          <p className="calendar-day-empty">
            <span className="calendar-narrow">{days} · </span>Nothing scheduled
          </p>
        )}
      </div>
    </section>
  );
}

/** One day: its heading, then events, free gaps and the now line in time
 *  order. */
export function CalendarDay({
  layout,
  context,
}: {
  layout: AgendaDay;
  context: DayContext;
}): React.ReactElement {
  const { day, isToday, isPast, isTomorrow, weekend, booked } = layout;
  const weekday = weekdayLabel(day);
  const isAllDay = (entry: AgendaEntry) => entry.kind === "event" && entry.event.all_day;
  const allDay = layout.entries.filter(isAllDay);
  const scaled = context.zoom === "scaled";
  const listed = layout.entries.filter((entry) => !isAllDay(entry));
  // Only the time-scaled view sizes entries by their minutes, and there a
  // declined event drawn during another sits over it rather than after it.
  const timed = scaled ? foldDeclined(listed) : listed;
  const scale = scaled ? agendaScale(timed, day, context.now) : undefined;
  const labels = scale ? labelPlacement(timed, scale) : undefined;
  return (
    <section
      className={`calendar-day${isToday ? " is-today" : ""}${isPast ? " is-past" : ""}${weekend ? " is-weekend" : ""}`}
      data-day={day}
      aria-label={fullDayLabel(day)}
    >
      <header className="calendar-day-heading">
        <strong>{Number(day.slice(8))}</strong>
        <span>
          {isToday ? (
            "Today"
          ) : isTomorrow ? (
            <>
              <span className="calendar-wide">Tomorrow</span>
              <span className="calendar-narrow">{weekday}</span>
            </>
          ) : (
            weekday
          )}
        </span>
        {booked > 0 && (
          <small title="Time booked in timed events">
            {eventDuration({ start: 0, end: booked * 60_000 })} busy
          </small>
        )}
      </header>
      <div className="calendar-day-body">
        {layout.empty && <p className="calendar-day-empty">Nothing scheduled</p>}
        {allDay.map((entry) => renderEntry(entry, day, context))}
        {timed.length > 0 && (
          <div
            className={`calendar-timed${timed.some((entry) => entry.kind === "event" || entry.kind === "overlap") ? " has-spine" : ""}`}
          >
            {timed.map((entry) => renderEntry(entry, day, context, scale, labels?.get(entry)))}
          </div>
        )}
      </div>
    </section>
  );
}

/** Where a part or overlap label goes on the time scale. Before anything
 *  takes time it stays in the flow; after that it takes no height, so the
 *  hours stay evenly spaced. It sits in the free time above its entry when
 *  that is tall enough; a part label can instead sit under the time of a
 *  free row it starts with. Otherwise only its mark shows. */
type LabelPlacement = "flow" | "above" | "below" | "hidden";

/** Free minutes a label needs above its entry: its 16px line, with room to
 *  spare at the smaller 60px hour. */
const LABEL_ROOM = 20;


function labelPlacement(
  timed: AgendaEntry[],
  scale: Map<AgendaEntry, ScaledSlot>,
): Map<AgendaEntry, LabelPlacement> {
  const out = new Map<AgendaEntry, LabelPlacement>();
  let started = false;
  timed.forEach((entry, index) => {
    if (entry.kind === "part" || entry.kind === "overlap") {
      // An overlap's label sits at the right, so it shares the band above
      // with a part label just before it.
      // A free row just above gives its lower part too: its own words sit
      // at its top.
      let room = scale.get(entry)?.lead ?? 0;
      let above = timed[index - 1];
      if (entry.kind === "overlap" && above?.kind === "part") {
        room += scale.get(above)?.lead ?? 0;
        above = timed[index - 2];
      }
      if (above?.kind === "gap") room += Math.max(0, (scale.get(above)?.span ?? 0) - GAP_WORDS);
      const next = timed[index + 1];
      const below =
        entry.kind === "part" &&
        next?.kind === "gap" &&
        (scale.get(next)?.span ?? 0) >= GAP_WORDS + LABEL_ROOM;
      out.set(
        entry,
        !started ? "flow" : room >= LABEL_ROOM ? "above" : below ? "below" : "hidden",
      );
    }
    if (entry.kind !== "part") started = true;
  });
  return out;
}

/** One entry of a day's timeline, keyed by what it is and when. */
function renderEntry(
  entry: AgendaEntry,
  day: string,
  context: DayContext,
  scale?: Map<AgendaEntry, ScaledSlot>,
  label: LabelPlacement = "flow",
): React.ReactElement {
  const slot = scale?.get(entry);
  switch (entry.kind) {
    case "now":
      return <CalendarNowLine key="now" at={entry.at} slot={slot} />;
    case "part":
      return (
        <div
          key={`part-${entry.part}`}
          className={`calendar-part${label === "flow" ? "" : ` is-${label}`}`}
          data-part={entry.part}
          style={scaleStyle(slot)}
        >
          <span>{DAY_PART_LABELS[entry.part]}</span>
          <ScaleTicks slot={slot} />
        </div>
      );
    case "gap":
      return (
        <CalendarGap
          key={`gap-${entry.start}`}
          day={day}
          start={entry.start}
          end={entry.end}
          slot={slot}
          onCreate={(range) => context.onCreate(day, range)}
        />
      );
    case "event":
      return (
        <EventEntry key={entry.event._id} entry={entry} day={day} context={context} slot={slot} />
      );
    case "overlap": {
      const range = clock.formatRange(entry.start, entry.end);
      const rows = (events: AgendaEventEntry[]) =>
        events.map((event) => (
          <EventEntry
            key={event.event._id}
            entry={event}
            day={day}
            context={context}
            slot={scale?.get(event)}
          />
        ));
      const [host, ...during] = entry.host ? entry.events : [];
      // On the time scale a declined event during another is laid out the
      // same way, though nothing overlaps: no label, no bracket.
      const overlaps = entry.count > 1;
      return (
        <div
          key={`overlap-${entry.start}`}
          className={`calendar-overlap${host ? " has-host" : ""}${overlaps ? "" : " is-declined-only"}${label === "flow" ? "" : ` label-${label}`}`}
          role="group"
          aria-label={overlaps ? `${entry.count} events overlap, ${range}` : range}
          style={scaleStyle(slot)}
        >
          <ScaleTicks slot={slot} />
          {overlaps && (
            <div className="calendar-overlap-label" aria-hidden>
              <span>Overlap</span> {range}
            </div>
          )}
          {host ? (
            <>
              <div className="calendar-overlap-host">{rows([host])}</div>
              <div className="calendar-overlap-during">{rows(during)}</div>
            </>
          ) : (
            rows(entry.events)
          )}
        </div>
      );
    }
  }
}

function EventEntry({
  entry,
  day,
  context,
  slot,
}: {
  entry: AgendaEventEntry;
  day: string;
  context: DayContext;
  slot?: ScaledSlot;
}): React.ReactElement {
  const { event } = entry;
  const calendar = eventCalendar(context.view, event)!;
  return (
    <CalendarEventRow
      event={event}
      facts={entry.facts}
      day={day}
      now={context.now}
      calendar={calendar}
      owner={
        context.sharedNames.has(calendar.summary)
          ? context.accounts[event.account_id]?.email
          : undefined
      }
      slot={slot}
      onOpen={context.onOpen}
    />
  );
}
