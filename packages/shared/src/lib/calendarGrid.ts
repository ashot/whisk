import type { CalendarEvent } from "./calendarTypes";
import { localDayStart } from "./calendar";
import { minuteOfDay } from "./calendarLayout";

// One day as an hour grid: the hours around its events drawn to scale, and
// long empty stretches folded into a thin bar, so a day shows its shape
// without a screen of blank hours. Within a drawn stretch a pixel is a
// fixed number of minutes, so dragging maps straight back to a time. Pure,
// so the rules are tested without a screen.

const DAY_MINUTES = 24 * 60;

/** Pixels per hour where hours are drawn. */
export const GRID_HOUR = 56;
/** Height of a folded stretch, whatever its length. */
export const GRID_FOLD = 26;
/** Free time at least this long between events folds away. */
export const GRID_FOLD_MIN = 120;
/** The shortest an event card draws, in pixels. */
export const GRID_MIN_CARD = 22;
/** Minutes a drag snaps to. */
export const GRID_SNAP = 15;

/** A stretch of the day, in minutes from local midnight. */
export type GridSegment = {
  from: number;
  to: number;
  /** Pixels from the top of the grid. */
  top: number;
  height: number;
  /** Drawn as a thin bar rather than to scale. */
  fold: boolean;
};

export type GridCard = {
  event: CalendarEvent;
  /** Minutes from local midnight, clipped to the day. */
  from: number;
  to: number;
  top: number;
  height: number;
  /** Which of its cluster's side by side columns it takes. */
  column: number;
  columns: number;
};

export type DayGrid = {
  segments: GridSegment[];
  height: number;
  /** Whole hours drawn to scale, with where their line falls. */
  hours: Array<{ minute: number; y: number }>;
  cards: GridCard[];
};

export type DayGridOptions = {
  /** Today's present moment: the hour around it always draws. */
  now?: number;
  /** Folds opened by the person, by the minute they start at. */
  open?: ReadonlySet<number>;
};

const floorHour = (minute: number) => Math.floor(minute / 60) * 60;
const ceilHour = (minute: number) => Math.ceil(minute / 60) * 60;

/** Lays out one day's timed events (all-day ones are ignored). */
export function dayGrid(
  events: CalendarEvent[],
  day: string,
  { now, open }: DayGridOptions = {},
): DayGrid {
  const timed = events
    .filter((event) => !event.all_day)
    .map((event) => ({
      event,
      from: minuteOfDay(event.start, day),
      to: minuteOfDay(event.end, day),
    }))
    .filter((row) => row.to > row.from)
    .sort((a, b) => a.from - b.from || b.to - a.to);

  // The hours drawn: each event's own, widened to whole hours, and the
  // hour holding now. Stretches closer together than a fold join up.
  const wanted: Array<[number, number]> = timed.map((row) => [
    floorHour(row.from),
    Math.min(DAY_MINUTES, Math.max(ceilHour(row.to), floorHour(row.from) + 60)),
  ]);
  if (now !== undefined) {
    const start = localDayStart(day);
    if (now >= start && now < start + DAY_MINUTES * 60_000) {
      const minute = floorHour(minuteOfDay(now, day));
      wanted.push([minute, Math.min(DAY_MINUTES, minute + 60)]);
    }
  }
  wanted.sort((a, b) => a[0] - b[0]);
  const shown: Array<[number, number]> = [];
  for (const [from, to] of wanted) {
    const last = shown.at(-1);
    if (last && from - last[1] < GRID_FOLD_MIN) last[1] = Math.max(last[1], to);
    else shown.push([from, to]);
  }

  // Everything between drawn stretches is a fold, unless opened.
  const raw: Array<{ from: number; to: number; fold: boolean }> = [];
  let cursor = 0;
  for (const [from, to] of shown) {
    if (from > cursor) raw.push({ from: cursor, to: from, fold: true });
    raw.push({ from, to, fold: false });
    cursor = to;
  }
  if (cursor < DAY_MINUTES) raw.push({ from: cursor, to: DAY_MINUTES, fold: true });
  // An opened fold draws to scale and merges with its neighbours.
  const merged: typeof raw = [];
  for (const segment of raw) {
    const fold = segment.fold && !open?.has(segment.from);
    const last = merged.at(-1);
    if (last && !last.fold && !fold) last.to = segment.to;
    else merged.push({ ...segment, fold });
  }

  let top = 0;
  const segments = merged.map((segment): GridSegment => {
    const height = segment.fold
      ? GRID_FOLD
      : ((segment.to - segment.from) / 60) * GRID_HOUR;
    const out = { ...segment, top, height };
    top += height;
    return out;
  });
  const grid: DayGrid = { segments, height: top, hours: [], cards: [] };
  for (const segment of segments) {
    if (segment.fold) continue;
    for (let minute = ceilHour(segment.from); minute < segment.to; minute += 60)
      grid.hours.push({ minute, y: gridY(grid, minute) });
  }

  // Events that run at once sit side by side; a cluster is a run of events
  // that overlap one another, and all of it shares one column count.
  let cluster: GridCard[] = [];
  let clusterEnd = -1;
  let columnEnds: number[] = [];
  const settle = () => {
    for (const card of cluster) card.columns = columnEnds.length;
    cluster = [];
    columnEnds = [];
  };
  for (const row of timed) {
    if (row.from >= clusterEnd) settle();
    let column = columnEnds.findIndex((end) => end <= row.from);
    if (column < 0) column = columnEnds.push(0) - 1;
    columnEnds[column] = row.to;
    clusterEnd = Math.max(clusterEnd, row.to);
    const cardTop = gridY(grid, row.from);
    const card: GridCard = {
      ...row,
      top: cardTop,
      height: Math.max(GRID_MIN_CARD, gridY(grid, row.to) - cardTop),
      column,
      columns: 1,
    };
    cluster.push(card);
    grid.cards.push(card);
  }
  settle();
  return grid;
}

/** Where a minute of the day falls on the grid, in pixels from its top. */
export function gridY(grid: Pick<DayGrid, "segments">, minute: number): number {
  for (const segment of grid.segments) {
    if (minute <= segment.to || segment === grid.segments.at(-1))
      return (
        segment.top +
        (Math.max(0, Math.min(minute, segment.to) - segment.from) / (segment.to - segment.from)) *
          segment.height
      );
  }
  return 0;
}

/** The minute of the day at `y` pixels from the grid's top, clamped to
 *  the day. Inside a fold it is proportional, so a drag across one still
 *  moves through its hours. */
export function gridMinute(grid: Pick<DayGrid, "segments" | "height">, y: number): number {
  const clamped = Math.max(0, Math.min(grid.height, y));
  for (const segment of grid.segments)
    if (clamped <= segment.top + segment.height)
      return segment.from + ((clamped - segment.top) / segment.height) * (segment.to - segment.from);
  return DAY_MINUTES;
}

/** A minute rounded to the snap step. */
export function snapMinute(minute: number, step = GRID_SNAP): number {
  return Math.round(minute / step) * step;
}

/** The moment `minute` wall-clock minutes into `day`, honest across a
 *  clock change. */
export function dayMinuteStamp(day: string, minute: number): number {
  const date = new Date(localDayStart(day));
  date.setMinutes(Math.round(minute));
  return date.getTime();
}

/** Where a dragged event lands: the same length, starting at the snapped
 *  minute (kept inside the day). */
export function movedRange(
  event: Pick<CalendarEvent, "start" | "end">,
  day: string,
  startMinute: number,
): { start: number; end: number } {
  const length = event.end - event.start;
  const lengthMinutes = Math.min(DAY_MINUTES, length / 60_000);
  const minute = Math.max(0, Math.min(DAY_MINUTES - lengthMinutes, snapMinute(startMinute)));
  const start = dayMinuteStamp(day, minute);
  return { start, end: start + length };
}

/** A range picked by dragging from one minute to another on a day, in
 *  either direction: snapped, at least one step long. */
export function pickedRange(
  day: string,
  a: number,
  b: number,
  minimum = GRID_SNAP,
): { start: number; end: number } {
  let from = snapMinute(Math.min(a, b));
  let to = snapMinute(Math.max(a, b));
  if (to - from < minimum) to = from + minimum;
  if (to > DAY_MINUTES) {
    to = DAY_MINUTES;
    from = Math.min(from, to - minimum);
  }
  return { start: dayMinuteStamp(day, from), end: dayMinuteStamp(day, to) };
}
