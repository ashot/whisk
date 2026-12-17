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

/** An hour mark on the time-scaled timeline. `above` is minutes above the
 *  top of the entry it belongs to (inside the free time drawn before it);
 *  otherwise `fraction` is how far down the entry it falls, so a row held
 *  taller than its length by its text still carries its hours in order. */
export type ScaledTick = {
  at: number;
  above: number | null;
  fraction: number | null;
  /** Inside free time (a lead or a gap), where the mark can run across. */
  free: boolean;
};

/** Where a long free stretch is cut short, placed like a tick, with the
 *  minutes the cut leaves out. */
export type ScaledFold = {
  above: number | null;
  fraction: number | null;
  minutes: number;
};

/** How one timed entry draws on the hour scale: the free minutes before it
 *  that no gap row shows, its own length in minutes, and the hours in both.
 *  All minutes are drawn minutes: a free stretch longer than
 *  SCALE_FREE_CAP draws at the cap, with a fold where the rest is left out. */
export type ScaledSlot = {
  lead: number;
  span: number;
  ticks: ScaledTick[];
  folds: ScaledFold[];
  /** How far down the entry the present falls, when it runs now. The now
   *  line yields to a live event, so on the scale the spine marks it. */
  now: number | null;
  /** For an event inside an overlap group (other than its long block):
   *  minutes from the group's top to where it draws, so a taller card above
   *  it cannot push it off its time, and which of the group's side by side
   *  columns it takes. Null and 0 of 1 elsewhere. */
  at: number | null;
  column: number;
  columns: number;
  /** For free time: drawn minutes left off its top, under the card above
   *  that drew taller than its length. */
  skip: number;
};

/** The shortest a row draws on the scale, in minutes. A shorter event
 *  draws this tall, and the free time after it gives the extra back, so
 *  the hours after it stay on the scale. */
export const SCALE_MIN_ROW = 30;

/** The longest free stretch drawn at full scale, in minutes. Past it the
 *  middle folds away, so a free afternoon keeps its shape without filling
 *  the screen. */
export const SCALE_FREE_CAP = 180;

/** Drawn minutes kept clear of hour marks on each side of a fold. */
const FOLD_CLEAR = 10;

/** A free stretch on the scale: its drawn minutes, where a moment inside it
 *  draws (null inside the fold), and the fold, if it has one. Half the cap
 *  shows on each side of the fold. */
function freeRun(from: number, to: number) {
  const real = Math.max(0, to - from) / MINUTE;
  const half = SCALE_FREE_CAP / 2;
  const folded = real > SCALE_FREE_CAP;
  return {
    drawn: folded ? SCALE_FREE_CAP : real,
    offset(stamp: number): number | null {
      const minute = (stamp - from) / MINUTE;
      if (!folded) return minute;
      const drawn =
        minute <= half ? minute : real - minute <= half ? SCALE_FREE_CAP - (real - minute) : null;
      // An hour right at the fold would sit on its mark.
      return drawn === null || Math.abs(drawn - half) < FOLD_CLEAR ? null : drawn;
    },
    /** The moment drawn `drawn` minutes down the stretch. */
    time(drawn: number): number {
      const minute = Math.max(0, Math.min(folded ? SCALE_FREE_CAP : real, drawn));
      if (!folded || minute <= half) return from + minute * MINUTE;
      return to - (SCALE_FREE_CAP - minute) * MINUTE;
    },
    fold: folded ? { at: half, minutes: real - SCALE_FREE_CAP } : null,
  };
}

function busyRun(from: number, to: number) {
  return {
    drawn: (to - from) / MINUTE,
    offset: (stamp: number): number | null => (stamp - from) / MINUTE,
    fold: null,
  };
}

/** Smallest step a new event's start snaps to when picked on the scale. */
const PICK_STEP = 15 * MINUTE;

/** The new event a click `drawn` minutes down a time-scaled free stretch
 *  offers: half an hour from the quarter hour under the pointer, kept
 *  inside the stretch. */
export function scaledGapPick(
  start: number,
  end: number,
  drawn: number,
  skip = 0,
): { start: number; end: number } {
  const time = freeRun(start, end).time(drawn + skip);
  const snapped = Math.floor(time / PICK_STEP) * PICK_STEP;
  const from = Math.max(start, Math.min(end - PICK_STEP, snapped));
  return { start: from, end: Math.min(end, from + 30 * MINUTE) };
}

/** Where `stamp` draws inside a time-scaled free stretch, in drawn minutes
 *  from its top. A moment inside the fold draws at the fold. */
export function scaledGapOffset(start: number, end: number, stamp: number, skip = 0): number {
  const run = freeRun(start, end);
  return Math.max(0, (run.offset(stamp) ?? run.fold!.at) - skip);
}

/** For the time-scaled view: a declined event that starts during the event
 *  before it folds into a group with that event, laid out like an overlap
 *  so it takes no time of its own. Its count stays the events that overlap
 *  (one), so it draws without the overlap label. */
export function foldDeclined(entries: AgendaEntry[]): AgendaEntry[] {
  const out: AgendaEntry[] = [];
  for (const entry of entries) {
    // A part marker just before the declined event moves after the group.
    const marker = out.at(-1)?.kind === "part" ? out.at(-1) : undefined;
    const previous = out.at(marker ? -2 : -1);
    if (
      entry.kind !== "event" ||
      !entry.facts.declined ||
      !Number.isFinite(entry.start) ||
      !previous ||
      !(
        previous.kind === "overlap" ||
        (previous.kind === "event" &&
          Number.isFinite(previous.start) &&
          !previous.facts.declined)
      ) ||
      entry.start < previous.start ||
      entry.start >= scaledEnd(previous)
    ) {
      out.push(entry);
      continue;
    }
    const group: AgendaOverlapEntry =
      previous.kind === "overlap"
        ? { ...previous, events: [...previous.events] }
        : {
            kind: "overlap",
            start: previous.start,
            end: scaledEnd(previous),
            part: previous.part,
            count: 1,
            host: previous.event._id,
            events: [previous],
          };
    const end = scaledEnd(entry);
    if (end > group.end) {
      // Running past its host, the host no longer covers the group.
      group.end = end;
      if (!coversTo(group, end)) group.host = null;
    }
    group.events.push(entry);
    if (marker) out.pop();
    out[out.length - 1] = group;
    if (marker) out.push(marker);
  }
  return out;
}

function scaledEnd(entry: AgendaEventEntry | AgendaOverlapEntry): number {
  return entry.kind === "overlap" ? entry.end : entry.start + entry.facts.minutes * MINUTE;
}

function coversTo(group: AgendaOverlapEntry, end: number): boolean {
  const host = group.events.find((event) => event.event._id === group.host);
  return !!host && scaledEnd(host) >= end;
}

/** Lays a day's timed entries (all-day ones left out) on an hour scale.
 *  Every whole hour from the first entry to the last lands on exactly one
 *  entry, except those inside a fold. Events inside an overlap group get
 *  their own slots, placed from the group's top and in columns, with no
 *  ticks. */
export function agendaScale(
  entries: AgendaEntry[],
  day: string,
  now?: number,
): Map<AgendaEntry, ScaledSlot> {
  const dayEnd = localDayStart(addCalendarDays(day, 1));
  const slots = new Map<AgendaEntry, ScaledSlot>();
  const timed = entries.filter((entry) => entry.kind !== "event" || !entry.event.all_day);
  const range = (entry: AgendaEntry): [number, number] => {
    switch (entry.kind) {
      case "event":
        return [entry.start, entry.start + entry.facts.minutes * MINUTE];
      case "gap":
      case "overlap":
        return [entry.start, Math.min(entry.end, dayEnd)];
      case "now":
        return [entry.at, entry.at];
      case "part": {
        // A marker sits where the entry after it begins.
        const next = timed[timed.indexOf(entry) + 1];
        const start = next ? range(next)[0] : entry.start;
        return [start, start];
      }
    }
  };
  let cursor = timed.length ? range(timed[0])[0] : 0;
  // Drawn minutes the rows so far run past their times, which the next
  // free time gives back.
  let debt = 0;
  for (const entry of timed) {
    const [start, end] = range(entry);
    const before = freeRun(Math.min(cursor, start), start);
    const eaten = Math.min(debt, before.drawn);
    debt -= eaten;
    const lead = before.drawn - eaten;
    // An hour inside minutes given back draws at the top of what is left,
    // where its row begins, rather than not at all.
    const leadOffset = (stamp: number) => {
      const offset = before.offset(stamp);
      return offset === null ? null : Math.max(0, offset - eaten);
    };
    let span: number;
    let skip = 0;
    let own: (stamp: number) => number | null;
    let ownFold: { at: number; minutes: number } | null = null;
    if (entry.kind === "gap") {
      const run = freeRun(start, end);
      skip = Math.min(debt, Math.max(0, run.drawn - SCALE_MIN_ROW));
      debt -= skip;
      span = run.drawn - skip;
      own = (stamp) => {
        const offset = run.offset(stamp);
        return offset === null ? null : Math.max(0, offset - skip);
      };
      if (run.fold && run.fold.at >= skip)
        ownFold = { at: run.fold.at - skip, minutes: run.fold.minutes };
    } else {
      const real = (end - start) / MINUTE;
      const rows = entry.kind === "event" || entry.kind === "overlap";
      span = rows ? Math.max(real, SCALE_MIN_ROW) : real;
      debt += span - real;
      own = (stamp) => (real ? ((stamp - start) / MINUTE) * (span / real) : 0);
    }
    const ticks: ScaledTick[] = [];
    // Hours from where the last entry ended: an entry that starts inside
    // the one before only takes the hours after it.
    for (let hour = nextHour(cursor); hour < end; hour = nextHour(hour + 1)) {
      const inLead = hour < start;
      const offset = inLead ? leadOffset(hour) : own(hour);
      if (offset === null) continue;
      // Two hours given back both land on the top: the later one shows.
      const last = ticks.at(-1);
      const above = inLead ? lead - offset : null;
      const fraction = inLead ? null : span ? offset / span : 0;
      const top = (tick: { above: number | null; fraction: number | null }) =>
        tick.above !== null ? -tick.above : (tick.fraction ?? 0) * span;
      if (last && top(last) === top({ above, fraction })) ticks.pop();
      ticks.push({ at: hour, above, fraction, free: inLead || entry.kind === "gap" });
    }
    const folds: ScaledFold[] = [];
    if (before.fold && before.fold.at >= eaten)
      folds.push({
        above: lead - (before.fold.at - eaten),
        fraction: null,
        minutes: before.fold.minutes,
      });
    if (ownFold)
      folds.push({ above: null, fraction: ownFold.at / span, minutes: ownFold.minutes });
    const live =
      now !== undefined && entry.kind !== "now" && span > 0 && start <= now && now < end
        ? own(now)
        : null;
    slots.set(entry, {
      lead,
      span,
      ticks,
      folds,
      now: live === null ? null : live / span,
      at: null,
      column: 0,
      columns: 1,
      skip,
    });
    if (entry.kind === "overlap") {
      // What happens during the group is placed by its time from the top.
      // Events that run at once take side by side columns (beside the
      // host, if there is one), and a card only moves down when the one
      // above it in its column draws taller than its length.
      const inner = entry.events.filter((event) => event.event._id !== entry.host);
      const columns: Array<{ end: number; floor: number }> = [];
      const placed = inner.map((event) => {
        const [eventStart, eventEnd] = range(event);
        const offset = (eventStart - entry.start) / MINUTE;
        const minutes = (eventEnd - eventStart) / MINUTE;
        let column = columns.findIndex((taken) => taken.end <= eventStart);
        if (column < 0) column = columns.push({ end: 0, floor: 0 }) - 1;
        const at = Math.max(offset, columns[column].floor);
        columns[column] = { end: eventEnd, floor: at + Math.max(minutes, SCALE_MIN_ROW) };
        return { event, at, column, minutes };
      });
      for (const event of entry.events)
        if (event.event._id === entry.host)
          slots.set(event, {
            lead: 0,
            span: (Math.min(range(event)[1], end) - range(event)[0]) / MINUTE,
            ticks: [],
            folds: [],
            now: null,
            at: null,
            column: 0,
            columns: 1,
            skip: 0,
          });
      for (const { event, at, column, minutes } of placed)
        slots.set(event, {
          lead: 0,
          span: minutes,
          ticks: [],
          folds: [],
          now: null,
          at,
          column,
          columns: columns.length,
          skip: 0,
        });
    }
    cursor = Math.max(cursor, end);
  }
  return slots;
}
/** The first whole local hour at or after `stamp`. */
function nextHour(stamp: number): number {
  const date = new Date(stamp);
  if (date.getMinutes() || date.getSeconds() || date.getMilliseconds()) {
    date.setMinutes(0, 0, 0);
    date.setHours(date.getHours() + 1);
  }
  return date.getTime();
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
