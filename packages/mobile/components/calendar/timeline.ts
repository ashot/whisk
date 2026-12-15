import type { CalendarEvent } from "@mail/shared/src/lib/calendarTypes";
import { dayLayout, minuteOfDay, type TimelineItem } from "@mail/shared/src/lib/calendarLayout";

// The day timeline's geometry, kept apart from the view so it can be
// tested: where the day opens, how tall a block draws, and how far its tap
// area reaches past what is drawn.

export const HOUR_HEIGHT = 64;
// The length overlap is judged by: a 15 minute meeting is one line, so
// back-to-back short meetings stack in one column.
export const MIN_MINUTES = 15;
// The shortest a block draws, so its title fits on one line, and the
// shortest its tap area reaches (Apple's 44pt).
export const MIN_BLOCK_HEIGHT = 22;
export const MIN_TAP_HEIGHT = 44;

export const minuteY = (minute: number) => (minute / 60) * HOUR_HEIGHT;

// The room above midnight's rule, so the 12 AM label is not cut. Scrolled
// to an hour, the same room shows the last minutes of the hour before.
export const TOP_INSET = 8;
const INSET_MINUTES = (TOP_INSET / HOUR_HEIGHT) * 60;

const hour = (minute: number) => Math.floor(minute / 60) * 60;

/** The whole hour at or above `top` that cuts no block, as far up as
 *  `lowest`. A block is cut when it starts above the hour and still shows
 *  in the inset above it: one that ends right on the hour would leave its
 *  last few minutes as a sliver under the top edge. Moving the top up to a
 *  block's start can put it inside an earlier one, so this repeats; each
 *  pass moves the top strictly up, so it ends. */
function uncutHour(timed: TimelineItem[], top: number, lowest: number): number {
  for (;;) {
    const at = hour(top);
    const cut = timed.find(
      (item) => item.startMinute < at && item.endMinute > at - INSET_MINUTES && item.startMinute >= lowest,
    );
    if (!cut) return at;
    top = cut.startMinute;
  }
}

function timedItems(events: CalendarEvent[], day: string): TimelineItem[] {
  return dayLayout(events, day, MIN_MINUTES).timed.filter((item) => !item.continuesBefore);
}

function clampTop(top: number, viewportMinutes: number): number {
  const last = hour(Math.max(0, 24 * 60 - viewportMinutes));
  return Math.max(0, Math.min(last, top));
}

/** Where the timeline opens, as a minute of the day on a whole hour, so the
 *  hour's label shows at the top and no block is cut by the top edge.
 *
 *  On today the now line sits about a third of the way down the visible
 *  hours, so the last hour or two show above it; a meeting still to come or
 *  in progress that starts higher shows whole, as long as the now line stays
 *  on screen. The top then moves up, hour by hour, until no event crosses
 *  it, as far as keeps the now line in view. On another day it is the hour
 *  before the first event, else 7 AM. */
export function initialMinute(
  events: CalendarEvent[],
  day: string,
  today: string,
  now: number,
  viewportMinutes = 480,
): number {
  const timed = timedItems(events, day);
  let top: number;
  if (day === today) {
    const nowMinute = minuteOfDay(now, day);
    const lowest = nowMinute - viewportMinutes * 0.75;
    top = nowMinute - viewportMinutes / 3;
    const current = timed.find((item) => item.event.end > now);
    if (current && current.startMinute - 15 < top) top = Math.max(current.startMinute - 15, lowest);
    top = uncutHour(timed, top, lowest);
  } else {
    top = hour(Math.min(timed[0] ? timed[0].startMinute : 8 * 60, 15 * 60) - 15);
  }
  return clampTop(top, viewportMinutes);
}

/** Where the timeline scrolls to show a just-saved event that starts at
 *  `minute`: the whole hour an hour above it, moved up past any block it
 *  would cut, as long as the event stays in view. */
export function landingMinute(
  events: CalendarEvent[],
  day: string,
  minute: number,
  viewportMinutes = 480,
): number {
  const lowest = minute + 30 - viewportMinutes;
  return clampTop(uncutHour(timedItems(events, day), Math.max(0, minute - 60), lowest), viewportMinutes);
}

/** A block's drawn height: its length, at least one line of title. */
export function blockHeight(item: Pick<TimelineItem, "startMinute" | "endMinute">): number {
  return Math.max(minuteY(item.endMinute - item.startMinute) - 2, MIN_BLOCK_HEIGHT);
}

/** How far each block's tap area reaches above and below what is drawn, so
 *  a short block takes a 44pt tap, without reaching over a neighbour in its
 *  column (that tap is the neighbour's). Keyed by event id. */
export function blockHitSlops(items: TimelineItem[]): Record<string, { top: number; bottom: number }> {
  const box = items.map((item) => {
    const top = minuteY(item.startMinute);
    return {
      id: item.event._id,
      top,
      bottom: top + blockHeight(item),
      left: item.column / item.columns,
      right: (item.column + item.span) / item.columns,
    };
  });
  const out: Record<string, { top: number; bottom: number }> = {};
  for (const a of box) {
    const want = Math.max(0, (MIN_TAP_HEIGHT - (a.bottom - a.top)) / 2);
    let above = want;
    let below = want;
    for (const b of box) {
      if (b === a || b.left >= a.right || a.left >= b.right) continue;
      if (b.top < a.top) above = Math.min(above, Math.max(0, a.top - b.bottom));
      else below = Math.min(below, Math.max(0, b.top - a.bottom));
    }
    out[a.id] = { top: above, bottom: below };
  }
  return out;
}
