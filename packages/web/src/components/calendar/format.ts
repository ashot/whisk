import { localDayStart } from "@mail/shared/src/lib/calendar";

// Date and time formats the timeline shows, in the person's locale.

const fullDate = new Intl.DateTimeFormat(undefined, { dateStyle: "full" });
const weekdayShort = new Intl.DateTimeFormat(undefined, { weekday: "short" });

/** "9:30 AM" (or the locale's form). */
export const clock = new Intl.DateTimeFormat(undefined, { timeStyle: "short" });

/** "December 2026", or "December" without the year. */
export function monthLabel(day: string, year = true): string {
  return new Intl.DateTimeFormat(undefined, {
    month: "long",
    ...(year ? { year: "numeric" } : {}),
  }).format(localDayStart(day));
}

/** "Wednesday, December 16, 2026". */
export function fullDayLabel(day: string): string {
  return fullDate.format(localDayStart(day));
}

/** "Wed". */
export function weekdayLabel(day: string): string {
  return weekdayShort.format(localDayStart(day));
}

const shortDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

/** "Dec 21 – 27", or "Dec 28 – Jan 3" across a month. */
export function dayRangeLabel(first: string, last: string): string {
  return shortDate.formatRange(localDayStart(first), localDayStart(last));
}

/** "Sun – Tue". */
export function weekdayRangeLabel(first: string, last: string): string {
  return `${weekdayLabel(first)} – ${weekdayLabel(last)}`;
}

/** "9 AM" (or the locale's form): the hour marks of the time-scaled view. */
export const hourLabel = new Intl.DateTimeFormat(undefined, { hour: "numeric" });

const weekdayNarrow = new Intl.DateTimeFormat(undefined, { weekday: "narrow" });

/** "W": a weekday as one letter, where only a letter fits. */
export function weekdayInitial(day: string): string {
  return weekdayNarrow.format(localDayStart(day));
}

const monthShort = new Intl.DateTimeFormat(undefined, { month: "short" });

/** "Jan". */
export function monthShortLabel(day: string): string {
  return monthShort.format(localDayStart(day));
}
