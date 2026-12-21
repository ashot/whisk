// The date and time pickers of the event form. Days are "YYYY-MM-DD" and
// times "HH:MM", the same strings the form keeps.

import {
  addCalendarDays,
  eventDuration,
  localDayKey,
  localDayStart,
  localDateTime,
} from "./calendar";

const pad = (value: number) => String(value).padStart(2, "0");
const SLOT_MINUTES = 15;

/** A time as the person's locale writes it: "4:00 PM", or "16:00". */
export function timeLabel(time: string): string {
  const stamp = localDateTime("2000-01-03", time);
  if (!Number.isFinite(stamp)) return time;
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  }).format(stamp);
}

/** A day as a short line: "Wed, Dec 23", with the year when it is not this
 *  year's. */
export function dayLabel(day: string, today = localDayKey()): string {
  const stamp = localDayStart(day);
  if (!Number.isFinite(stamp)) return day;
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }),
  }).format(stamp);
}

/** Reads a typed time: "4", "4p", "4:30pm", "430", "16:30", "1630",
 *  "noon", "midnight". A bare hour from 1 to 12 keeps the half of the day of
 *  `reference`, so retyping "5" over 4:00 PM means 5 PM. */
export function parseTimeText(text: string, reference = "09:00"): string | null {
  const value = text.trim().toLowerCase().replace(/\s+/g, "").replace(/\./g, "");
  if (!value) return null;
  if (value === "noon") return "12:00";
  if (value === "midnight") return "00:00";
  const match = /^(\d{1,2})(?::?(\d{2}))?(a|p|am|pm)?$/.exec(value);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = match[2] ? Number(match[2]) : 0;
  const meridiem = match[3]?.[0];
  if (minute > 59) return null;
  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (meridiem === "p" ? 12 : 0);
  } else if (hour > 23) {
    return null;
  } else if (hour >= 1 && hour <= 12 && !match[1].startsWith("0")) {
    const afternoon = Number(reference.slice(0, 2)) >= 12;
    hour = (hour % 12) + (afternoon ? 12 : 0);
  }
  return `${pad(hour)}:${pad(minute)}`;
}

export type TimeSlot = { time: string; label: string; hint?: string };

/** The times to offer, every quarter hour. For an end on the start's day,
 *  only the times after the start, each with the length it makes. */
export function timeSlots(after?: { day: string; time: string }, endDay?: string): TimeSlot[] {
  const slots: TimeSlot[] = [];
  const start =
    after && endDay === after.day ? localDateTime(after.day, after.time) : NaN;
  for (let minute = 0; minute < 24 * 60; minute += SLOT_MINUTES) {
    const time = `${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`;
    if (Number.isFinite(start)) {
      const end = localDateTime(endDay!, time);
      if (!(end > start)) continue;
      slots.push({
        time,
        label: timeLabel(time),
        hint: eventDuration({ start, end }),
      });
    } else slots.push({ time, label: timeLabel(time) });
  }
  return slots;
}

/** The slot to highlight for a time: the exact one, else the next one after
 *  it, else the last. */
export function nearestSlot(slots: TimeSlot[], time: string | null): number {
  if (!slots.length) return -1;
  if (!time) return 0;
  const index = slots.findIndex((slot) => slot.time >= time);
  return index === -1 ? slots.length - 1 : index;
}

/** The first of the month holding `day`. */
export function monthOf(day: string): string {
  return `${day.slice(0, 7)}-01`;
}

export function addMonths(month: string, count: number): string {
  const [year, index] = month.split("-").map(Number);
  const total = year * 12 + index - 1 + count;
  return `${Math.floor(total / 12)}-${pad((total % 12) + 1)}-01`;
}

/** The weeks shown for a month, each seven days, starting on
 *  `weekStartsOn` (0 Sunday, 1 Monday), with the spill from the months
 *  around it. */
export function monthWeeks(month: string, weekStartsOn = 0): string[][] {
  const first = new Date(localDayStart(month));
  const lead = (first.getDay() - weekStartsOn + 7) % 7;
  let day = addCalendarDays(month, -lead);
  const next = addMonths(month, 1);
  const weeks: string[][] = [];
  while (weeks.length === 0 || day < next) {
    const week: string[] = [];
    for (let i = 0; i < 7; i++) {
      week.push(day);
      day = addCalendarDays(day, 1);
    }
    weeks.push(week);
  }
  return weeks;
}

export function monthLabel(month: string): string {
  return new Intl.DateTimeFormat(undefined, {
    month: "long",
    year: "numeric",
  }).format(localDayStart(month));
}

/** Short weekday names in the order the grid shows them. */
export function weekdayLabels(weekStartsOn = 0): string[] {
  const format = new Intl.DateTimeFormat(undefined, { weekday: "narrow" });
  // 2000-01-02 was a Sunday.
  return Array.from({ length: 7 }, (_, i) =>
    format.format(localDayStart(addCalendarDays("2000-01-02", (i + weekStartsOn) % 7))),
  );
}
