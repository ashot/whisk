import type { CalendarEvent } from "./calendarTypes";
import {
  addCalendarDays,
  bookedMinutes,
  freeSlots,
  localDayStart,
  utcDayStamp,
} from "./calendar";
import { eventsByDay, minuteOfDay, weekDays } from "./calendarLayout";

// The agenda timeline as data: which days show, which empty runs fold into
// one row, and each day's entries in the order they draw (events, free
// gaps, the now line). Pure, so web and phone lay a day out the same way and
// the rules are tested without a screen.

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** Where in the day a moment falls, by wall clock minute. Morning,
 *  afternoon and evening are the day's working parts; the hours before 6 AM
 *  and from 10 PM read as their own, so a 5 AM flight or an 11 PM call
 *  looks as unusual as it is. */
export type DayPart = "early" | "morning" | "afternoon" | "evening" | "night";

/** First minute of each part after the early morning. */
export const DAY_PART_STARTS = {
  morning: 6 * 60,
  afternoon: 12 * 60,
  evening: 17 * 60,
  night: 22 * 60,
} as const;

export const DAY_PART_LABELS: Record<DayPart, string> = {
  early: "Early morning",
  morning: "Morning",
  afternoon: "Afternoon",
  evening: "Evening",
  night: "Late night",
};

export function dayPart(minute: number): DayPart {
  if (minute >= DAY_PART_STARTS.night) return "night";
  if (minute >= DAY_PART_STARTS.evening) return "evening";
  if (minute >= DAY_PART_STARTS.afternoon) return "afternoon";
  if (minute >= DAY_PART_STARTS.morning) return "morning";
  return "early";
}

export type ResponseLabel = "Reply needed" | "Maybe" | "Declined";

/** What a row shows about one event on one day, at `now`. */
export type AgendaEventFacts = {
  declined: boolean;
  /** Happening now and not declined. */
  live: boolean;
  /** Over: an all-day event on a past day, a timed one that has ended. */
  past: boolean;
  /** Days an all-day event covers, and which of them this is (1-based). */
  span: number;
  dayOfSpan: number;
  /** A timed event that started on an earlier day. */
  continues: boolean;
  /** Minutes of this day the event covers (0 for all-day). */
  minutes: number;
  response: ResponseLabel | null;
  /** Inside the window where a join link is useful: from 15 minutes before
   *  the start until it ends, unless declined. */
  joinable: boolean;
};

export function agendaEventFacts(
  event: CalendarEvent,
  day: string,
  now: number,
  today: string,
): AgendaEventFacts {
  const dayStart = localDayStart(day);
  const declined = event.my_response === "declined";
  return {
    declined,
    live: !event.all_day && event.start <= now && event.end > now && !declined,
    past: event.all_day ? day < today : event.end <= now,
    span: event.all_day ? Math.round((event.end - event.start) / DAY) : 1,
    dayOfSpan: event.all_day
      ? Math.round((utcDayStamp(day) - event.start) / DAY) + 1
      : 1,
    continues: !event.all_day && event.start < dayStart,
    minutes: event.all_day
      ? 0
      : (Math.min(event.end, dayStart + DAY) - Math.max(event.start, dayStart)) /
        MINUTE,
    response:
      event.my_response === "needsAction"
        ? "Reply needed"
        : event.my_response === "tentative"
          ? "Maybe"
          : declined
            ? "Declined"
            : null,
    joinable: !declined && event.end > now && event.start <= now + 15 * MINUTE,
  };
}

/** One event row of a day. */
export type AgendaEventEntry = {
  kind: "event";
  /** Sort key: -Infinity for all-day, else the start clipped to the day. */
  start: number;
  event: CalendarEvent;
  facts: AgendaEventFacts;
  /** Null for all-day events and timed ones continuing from an earlier
   *  day, which sit above the day's parts. */
  part: DayPart | null;
};

/** Free time between two events, offered as a new event. */
export type AgendaGapEntry = { kind: "gap"; start: number; end: number; part: DayPart };

/** Today's present moment, between the events around it. */
export type AgendaNowEntry = { kind: "now"; start: number; at: number; part: DayPart };

/** Timed events that run at the same time, drawn as one group. */
export type AgendaOverlapEntry = {
  kind: "overlap";
  /** The group's span, clipped to the day. */
  start: number;
  end: number;
  part: DayPart | null;
  /** Events that overlap, not counting declined ones. */
  count: number;
  /** The event that covers the whole span (a sitter block, a long
   *  workshop), which the others happen during. Null when none does. */
  host: string | null;
  /** The events in the span in start order, host first, including any
   *  declined ones that fall inside it. */
  events: AgendaEventEntry[];
};

/** Where a part of the day begins. Only parts the day's events use get
 *  one, and a day whose events all sit in one ordinary part gets none. */
export type AgendaPartEntry = { kind: "part"; start: number; part: DayPart };

export type AgendaEntry =
  | AgendaEventEntry
  | AgendaGapEntry
  | AgendaNowEntry
  | AgendaOverlapEntry
  | AgendaPartEntry;

export type AgendaDay = {
  day: string;
  isToday: boolean;
  isPast: boolean;
  isTomorrow: boolean;
  weekend: boolean;
  /** The day's events, all-day first (eventsForDay's order). */
  events: CalendarEvent[];
  /** Minutes booked in timed, non-declined events, overlaps counted once. */
  booked: number;
  /** What draws, in order: all-day events, then the timed run (continuing
   *  events, part markers, events, overlap groups, free gaps, now line). */
  entries: AgendaEntry[];
  /** No events and no free gaps to offer. */
  empty: boolean;
};

export type AgendaDayOptions = {
  now: number;
  today: string;
  /** Free gaps are offered only when an event can be created. */
  canCreate: boolean;
};

/** One day of the agenda from that day's events (eventsForDay's order). */
export function agendaDay(
  rows: CalendarEvent[],
  day: string,
  { now, today, canCreate }: AgendaDayOptions,
): AgendaDay {
  const dayStart = localDayStart(day);
  const isToday = day === today;
  const counts = (row: CalendarEvent) => !row.all_day && row.my_response !== "declined";
  const counted = rows.filter(counts);
  const clippedStart = (row: CalendarEvent) => Math.max(row.start, dayStart);
  // Free time is offered between events, from now on. Before the first
  // event and after the last it is just the edge of the day, so it draws
  // nothing; a day with no timed events keeps its one free row to create
  // from.
  const gaps = (
    !canCreate
      ? []
      : counted.length
        ? freeBetween(counted, dayStart, dayStart + dayLength(day), now)
        : freeSlots(rows, day, now)
  ).filter((gap) => gap.end > now);
  // Today's now line falls between events. While something is happening,
  // that event's own "Now" tag marks the present.
  const showNow =
    isToday && !counted.some((row) => row.start <= now && row.end > now);
  const partAt = (stamp: number) => dayPart(minuteOfDay(stamp, day));
  const flat: Array<AgendaEventEntry | AgendaGapEntry | AgendaNowEntry> = [
    ...rows.map((event): AgendaEventEntry => {
      const start = event.all_day ? -Infinity : clippedStart(event);
      return {
        kind: "event",
        start,
        event,
        facts: agendaEventFacts(event, day, now, today),
        part: event.all_day || event.start < dayStart ? null : partAt(start),
      };
    }),
    ...gaps.map(
      (gap): AgendaGapEntry => ({
        kind: "gap",
        start: gap.start,
        end: gap.end,
        part: partAt(gap.start),
      }),
    ),
    ...(showNow
      ? [{ kind: "now" as const, start: now - 0.5, at: now, part: partAt(now) }]
      : []),
  ].sort((a, b) => a.start - b.start);
  const entries = withParts(
    groupOverlaps(flat, overlapSpans(counted, dayStart, dayStart + dayLength(day))),
  );
  return {
    day,
    isToday,
    isPast: day < today,
    isTomorrow: day === addCalendarDays(today, 1),
    weekend: isWeekend(day),
    events: rows,
    booked: bookedMinutes(rows, day),
    entries,
    empty: !rows.length && !gaps.length,
  };
}

/** Shortest free time worth a row between two events. */
const MIN_GAP = 30 * MINUTE;

/** Free stretches between busy runs of `timed`, clipped to the day and
 *  starting no earlier than the next half hour after `now`. */
function freeBetween(
  timed: CalendarEvent[],
  dayStart: number,
  dayEnd: number,
  now: number,
): Array<{ start: number; end: number }> {
  const busy = timed
    .map((event) => [Math.max(event.start, dayStart), Math.min(event.end, dayEnd)])
    .filter(([start, end]) => end > start)
    .sort((a, b) => a[0] - b[0]);
  const floor = Math.ceil(now / (30 * MINUTE)) * 30 * MINUTE;
  const out: Array<{ start: number; end: number }> = [];
  let cursor = busy[0]?.[1] ?? dayEnd;
  for (const [start, end] of busy.slice(1)) {
    const from = Math.max(cursor, floor);
    if (start - from >= MIN_GAP) out.push({ start: from, end: start });
    cursor = Math.max(cursor, end);
  }
  return out;
}

/** Milliseconds in a local day: 23 or 25 hours across a clock change. */
function dayLength(day: string): number {
  return localDayStart(addCalendarDays(day, 1)) - localDayStart(day);
}

type OverlapSpan = { start: number; end: number; ids: string[]; host: string | null };

/** Runs of timed events that overlap one another, clipped to the day.
 *  Events that only touch end to start do not overlap. */
function overlapSpans(
  timed: CalendarEvent[],
  dayStart: number,
  dayEnd: number,
): OverlapSpan[] {
  const clip = (event: CalendarEvent) => ({
    event,
    start: Math.max(event.start, dayStart),
    end: Math.min(event.end, dayEnd),
  });
  const sorted = timed
    .map(clip)
    .filter((row) => row.end > row.start)
    .sort((a, b) => a.start - b.start || b.end - a.end);
  const spans: OverlapSpan[] = [];
  let group: typeof sorted = [];
  let groupEnd = -Infinity;
  const settle = () => {
    if (group.length > 1) {
      const start = group[0].start;
      const host = group
        .filter((row) => row.start <= start && row.end >= groupEnd)
        .sort((a, b) => b.end - b.start - (a.end - a.start))[0];
      spans.push({
        start,
        end: groupEnd,
        ids: group.map((row) => row.event._id),
        host: host ? host.event._id : null,
      });
    }
    group = [];
    groupEnd = -Infinity;
  };
  for (const row of sorted) {
    if (row.start >= groupEnd) settle();
    group.push(row);
    groupEnd = Math.max(groupEnd, row.end);
  }
  settle();
  return spans;
}

/** Folds each overlap span's events, and anything else drawn inside the
 *  span (a declined event), into one overlap entry. */
function groupOverlaps(
  flat: Array<AgendaEventEntry | AgendaGapEntry | AgendaNowEntry>,
  spans: OverlapSpan[],
): AgendaEntry[] {
  if (!spans.length) return flat;
  const out: AgendaEntry[] = [];
  let open: AgendaOverlapEntry | null = null;
  for (const entry of flat) {
    const span =
      entry.kind === "event" && Number.isFinite(entry.start)
        ? spans.find(
            (candidate) =>
              candidate.ids.includes(entry.event._id) ||
              (entry.start >= candidate.start && entry.start < candidate.end),
          )
        : undefined;
    if (entry.kind !== "event" || !span) {
      open = null;
      out.push(entry);
      continue;
    }
    if (!open || open.start !== span.start) {
      open = {
        kind: "overlap",
        start: span.start,
        end: span.end,
        part: entry.part,
        count: span.ids.length,
        host: span.host,
        events: [],
      };
      out.push(open);
    }
    if (entry.event._id === span.host) open.events.unshift(entry);
    else open.events.push(entry);
  }
  return out;
}

/** Adds a part marker where each part the day's events use begins. A day
 *  whose events all fall in one ordinary part needs no markers; an early
 *  morning or a late night is always named. */
function withParts(entries: AgendaEntry[]): AgendaEntry[] {
  const used = new Set<DayPart>();
  for (const entry of entries)
    if ((entry.kind === "event" || entry.kind === "overlap") && entry.part)
      used.add(entry.part);
  const unusual = used.has("early") || used.has("night");
  if (used.size < 2 && !unusual) return entries;
  const out: AgendaEntry[] = [];
  const marked = new Set<DayPart>();
  for (const entry of entries) {
    const part = entry.kind === "part" ? null : entry.part;
    if (part && used.has(part) && !marked.has(part)) {
      // A lone ordinary part next to an unusual one still reads better
      // named, so every used part gets its marker once any does.
      marked.add(part);
      out.push({ kind: "part", start: entry.start, part });
    }
    out.push(entry);
  }
  return out;
}

/** Weeks run Monday to Sunday, so a weekend's two days sit together at the
 *  end of their week. */
export const WEEK_STARTS_ON = 1;

/** A week of the timeline, shown as a separator above its first block. */
export type AgendaWeek = {
  /** Monday and Sunday of the week. */
  start: string;
  end: string;
  /** The week holding today, the one after it, or the one before it. */
  relative: "this" | "next" | "last" | null;
  /** Minutes booked across all seven days, timed and not declined. */
  booked: number;
};

export type AgendaBlock =
  | {
      kind: "day";
      day: string;
      /** First block of a month that is not the first block shown. */
      newMonth: boolean;
      /** The week this block starts, on the first block shown and the first
       *  block of every week after it. */
      week: AgendaWeek | null;
      layout: AgendaDay;
    }
  | {
      kind: "quiet";
      /** A run of two or more empty days within one month and one week,
       *  all weekdays or all weekend days. */
      days: string[];
      day: string;
      last: string;
      newMonth: boolean;
      week: AgendaWeek | null;
      isPast: boolean;
      weekend: boolean;
    };

export type AgendaTimeline = { days: string[]; blocks: AgendaBlock[] };

function isWeekend(day: string): boolean {
  const weekday = new Date(localDayStart(day)).getDay();
  return weekday === 0 || weekday === 6;
}

/** The agenda's days from `from`, `count` of them but none after `max`, with
 *  runs of empty days (never today) folded into one block. A run stays
 *  within one month and one week, and never mixes weekdays with a weekend,
 *  so a folded run sits inside the structure around it. */
export function agendaTimeline(
  events: CalendarEvent[],
  {
    from,
    count,
    max,
    ...options
  }: AgendaDayOptions & { from: string; count: number; max: string },
): AgendaTimeline {
  const days = Array.from({ length: count }, (_, index) =>
    addCalendarDays(from, index),
  ).filter((day) => day <= max);
  const weekOf = (day: string) => weekDays(day, WEEK_STARTS_ON)[0];
  // Every day of every week shown, so a week's total covers days before
  // `from` too.
  const weekStarts = [...new Set(days.map(weekOf))];
  const allDays = weekStarts.flatMap((start) => weekDays(start, WEEK_STARTS_ON));
  const byDay = eventsByDay(events, allDays);
  const thisWeek = weekOf(options.today);
  const week = (start: string): AgendaWeek => ({
    start,
    end: addCalendarDays(start, 6),
    relative:
      start === thisWeek
        ? "this"
        : start === addCalendarDays(thisWeek, 7)
          ? "next"
          : start === addCalendarDays(thisWeek, -7)
            ? "last"
            : null,
    booked: weekDays(start, WEEK_STARTS_ON).reduce(
      (sum, day) => sum + bookedMinutes(byDay[day], day),
      0,
    ),
  });
  const runs: Array<{ days: string[]; empty: boolean }> = [];
  for (const day of days) {
    const empty = day !== options.today && !byDay[day].length;
    const last = runs.at(-1);
    const previous = last?.days.at(-1);
    if (
      empty &&
      last?.empty &&
      previous &&
      previous.slice(0, 7) === day.slice(0, 7) &&
      weekOf(previous) === weekOf(day) &&
      isWeekend(previous) === isWeekend(day)
    )
      last.days.push(day);
    else runs.push({ days: [day], empty });
  }
  const blocks = runs.map((run, index): AgendaBlock => {
    const day = run.days[0];
    const previous = runs[index - 1]?.days.at(-1);
    const newMonth = !!previous && day.slice(0, 7) !== previous.slice(0, 7);
    const startsWeek = !previous || weekOf(previous) !== weekOf(day);
    const weekInfo = startsWeek ? week(weekOf(day)) : null;
    if (run.days.length > 1)
      return {
        kind: "quiet",
        days: run.days,
        day,
        last: run.days.at(-1)!,
        newMonth,
        week: weekInfo,
        isPast: day < options.today,
        weekend: isWeekend(day),
      };
    return {
      kind: "day",
      day,
      newMonth,
      week: weekInfo,
      layout: agendaDay(byDay[day], day, options),
    };
  });
  return { days, blocks };
}

/** One day of the two-week overview: when it is booked, as minutes from
 *  local midnight, for a glance at how full each day is. */
export type OverviewDay = {
  day: string;
  isToday: boolean;
  isPast: boolean;
  weekend: boolean;
  /** Minutes booked in timed, non-declined events, overlaps counted once. */
  booked: number;
  /** Booked stretches, merged where events touch or overlap, clipped to the
   *  day and in time order. */
  spans: Array<{ start: number; end: number }>;
  /** Timed events that count toward `booked`. */
  timed: number;
  /** All-day events (birthdays, holidays, trips). */
  allDay: number;
};

export type OverviewStrip = {
  days: OverviewDay[];
  /** The minutes of the day every day's bar covers, the same for all of
   *  them so their bars compare: morning to late night, widened to whole
   *  hours for anything that starts and ends outside it on one day. */
  from: number;
  to: number;
};

/** `count` days from `start` as an overview: each day's booked stretches,
 *  and one shared window of the day to draw them against. */
export function overviewStrip(
  events: CalendarEvent[],
  { start, count, today }: { start: string; count: number; today: string },
): OverviewStrip {
  const days = Array.from({ length: count }, (_, index) => addCalendarDays(start, index));
  const byDay = eventsByDay(events, days);
  let from: number = DAY_PART_STARTS.morning;
  let to: number = DAY_PART_STARTS.night;
  const out = days.map((day): OverviewDay => {
    const rows = byDay[day];
    const counted = rows.filter((row) => !row.all_day && row.my_response !== "declined");
    const spans: OverviewDay["spans"] = [];
    const sorted = counted
      .map((row) => ({ start: minuteOfDay(row.start, day), end: minuteOfDay(row.end, day) }))
      .filter((span) => span.end > span.start)
      .sort((a, b) => a.start - b.start);
    for (const span of sorted) {
      // Only an event held within the day widens the window: one running
      // on from yesterday or into tomorrow is clipped to it instead.
      if (span.start > 0 && span.end < 24 * 60) {
        from = Math.min(from, Math.floor(span.start / 60) * 60);
        to = Math.max(to, Math.ceil(span.end / 60) * 60);
      }
      const last = spans.at(-1);
      if (last && span.start <= last.end) last.end = Math.max(last.end, span.end);
      else spans.push({ ...span });
    }
    return {
      day,
      isToday: day === today,
      isPast: day < today,
      weekend: isWeekend(day),
      booked: bookedMinutes(rows, day),
      spans,
      timed: counted.length,
      allDay: rows.filter((row) => row.all_day && row.my_response !== "declined").length,
    };
  });
  return { days: out, from, to };
}
