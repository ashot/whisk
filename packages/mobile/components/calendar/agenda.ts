import type { CalendarEvent } from "@mail/shared/src/lib/calendarTypes";
import { dayRange, eventsByDay } from "@mail/shared/src/lib/calendarLayout";
import { addCalendarDays, localDayStart } from "@mail/shared/src/lib/calendar";

// The rows of the calendar list, kept apart from the view so they can be
// tested: a heading at each month change after the first, a block per day
// with events, and runs of empty days folded into one row. Days in `keep`
// (today, the day picked) always get a block of their own.

export type AgendaBlock =
  | { kind: "month"; key: string; month: string }
  | { kind: "day"; key: string; day: string; events: CalendarEvent[] }
  | { kind: "empty"; key: string; days: string[] };

export function agendaBlocks(
  events: CalendarEvent[],
  min: string,
  max: string,
  keep: string[],
  /** Events already bucketed by day (covering min…max), to skip a pass. */
  bucketed?: Record<string, CalendarEvent[]>,
): AgendaBlock[] {
  const days = dayRange(min, max);
  const byDay = bucketed && days.every((day) => day in bucketed) ? bucketed : eventsByDay(events, days);
  const blocks: AgendaBlock[] = [];
  let lastMonth = "";
  for (const day of days) {
    const month = day.slice(0, 7);
    if (month !== lastMonth) {
      if (lastMonth) blocks.push({ kind: "month", key: `m-${month}`, month });
      lastMonth = month;
    }
    const list = byDay[day] ?? [];
    const last = blocks[blocks.length - 1];
    if (!list.length && !keep.includes(day)) {
      if (last?.kind === "empty") last.days.push(day);
      else blocks.push({ kind: "empty", key: `e-${day}`, days: [day] });
      continue;
    }
    blocks.push({ kind: "day", key: `d-${day}`, day, events: list });
  }
  return blocks;
}

export function blockDays(block: AgendaBlock): string[] {
  return block.kind === "day" ? [block.day] : block.kind === "empty" ? block.days : [];
}

/** Whether an event is over, as shown under `day`: a timed one once it
 *  ends, an all-day one once that day ends. */
export function eventPast(event: CalendarEvent, day: string, now: number): boolean {
  return event.all_day ? localDayStart(addCalendarDays(day, 1)) <= now : event.end <= now;
}

/** The answer an event row names, shown and spoken. An invite nobody
 *  answered before it ended no longer asks for a reply. */
export function responseLabel(event: CalendarEvent, past: boolean): string | null {
  if (event.my_response === "needsAction") return past ? null : "Reply needed";
  if (event.my_response === "tentative") return "Maybe";
  if (event.my_response === "declined") return "Declined";
  return null;
}

/** The day at the top edge of the list: the first day of the last row (not
 *  a month heading) that starts at or above `edge`. `tops` holds each row's
 *  measured offset by index; rows not measured yet are skipped. */
export function dayAtEdge(blocks: AgendaBlock[], tops: Array<number | undefined>, edge: number): string | null {
  let day: string | null = null;
  for (let i = 0; i < blocks.length; i++) {
    const top = tops[i];
    if (top === undefined) continue;
    if (top > edge) break;
    const days = blockDays(blocks[i]);
    if (days.length) day = days[0];
  }
  return day;
}

/** The day the week strip should show for a list scrolled to `offset`: the
 *  first day whose heading sits in the top `band` of the list (a heading
 *  plainly in view beats the last sliver of the day above it), else the day
 *  whose rows run across the top edge. */
export function dayAtTop(
  blocks: AgendaBlock[],
  tops: Array<number | undefined>,
  offset: number,
  band: number,
): string | null {
  for (let i = 0; i < blocks.length; i++) {
    const top = tops[i];
    if (top === undefined || top < offset - 4) continue;
    if (top > offset + band) break;
    const days = blockDays(blocks[i]);
    if (days.length) return days[0];
  }
  return dayAtEdge(blocks, tops, offset + 12);
}
