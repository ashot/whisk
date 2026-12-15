import {
  localDateTime,
  localDayKey,
  localTimeInput,
} from "@mail/shared/src/lib/calendar";
import type { CalendarFormValues } from "@mail/shared/src/lib/calendarForm";

// The arithmetic behind the composer's date and time pickers. Times travel as
// the form's "HH:MM" (24 hour) strings; the wheels show them the way the
// device's locale writes a clock.

export type Meridiem = "AM" | "PM";

/** Whether the device writes times with AM and PM. */
export function uses12HourClock(locale?: string): boolean {
  try {
    const format = new Intl.DateTimeFormat(locale, { hour: "numeric" });
    const hour12 = format.resolvedOptions().hour12;
    if (typeof hour12 === "boolean") return hour12;
    return !/13/.test(format.format(new Date(2000, 0, 1, 13)));
  } catch {
    return true;
  }
}

/** "14:05" as the wheels see it: hour 2, minute 5, PM (or hour 14 on a 24
 *  hour clock, meridiem unused). */
export function splitTime(
  time: string,
  hour12: boolean,
): { hour: number; minute: number; meridiem: Meridiem } {
  const match = /^(\d{1,2}):(\d{2})$/.exec(time);
  const h = match ? Math.min(23, Number(match[1])) : 9;
  const minute = match ? Math.min(59, Number(match[2])) : 0;
  const meridiem: Meridiem = h >= 12 ? "PM" : "AM";
  if (!hour12) return { hour: h, minute, meridiem };
  return { hour: h % 12 === 0 ? 12 : h % 12, minute, meridiem };
}

/** The form's "HH:MM" for what the wheels show. */
export function joinTime(
  parts: { hour: number; minute: number; meridiem: Meridiem },
  hour12: boolean,
): string {
  let h = parts.hour;
  if (hour12) h = (parts.hour % 12) + (parts.meridiem === "PM" ? 12 : 0);
  return `${String(h).padStart(2, "0")}:${String(parts.minute).padStart(2, "0")}`;
}

/** The hour wheel: 12, 1 … 11 on a 12 hour clock, else 0 … 23. */
export function hourOptions(hour12: boolean): number[] {
  return hour12
    ? [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]
    : Array.from({ length: 24 }, (_, i) => i);
}

/** The minute wheel in `step` minute stops, plus the current minute when it
 *  sits between stops (an event Google gave us at 9:07 keeps its 07). */
export function minuteOptions(current: number, step = 5): number[] {
  const stops = Array.from({ length: Math.ceil(60 / step) }, (_, i) => i * step);
  if (!stops.includes(current) && current >= 0 && current < 60) {
    stops.push(current);
    stops.sort((a, b) => a - b);
  }
  return stops;
}

/** Lengths offered under a timed event, in minutes. */
export const DURATION_PRESETS = [15, 30, 45, 60, 90, 120] as const;

/** "30m", "1h", "1h 30m". */
export function durationLabel(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${rest}m`;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
}

/** The end fields for a timed event lasting `minutes` from the form's start,
 *  or null while the start is not a real local time. */
export function endAfter(
  form: Pick<CalendarFormValues, "startDay" | "startTime">,
  minutes: number,
): Pick<CalendarFormValues, "endDay" | "endTime"> | null {
  const start = localDateTime(form.startDay, form.startTime);
  if (!Number.isFinite(start)) return null;
  const end = start + minutes * 60_000;
  return { endDay: localDayKey(end), endTime: localTimeInput(end) };
}

/** How many minutes a timed form lasts, or null when a field does not make
 *  a real time. */
export function formMinutes(
  form: Pick<CalendarFormValues, "startDay" | "startTime" | "endDay" | "endTime">,
): number | null {
  const start = localDateTime(form.startDay, form.startTime);
  const end = localDateTime(form.endDay, form.endTime);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  return Math.round((end - start) / 60_000);
}

/** Whether the form's end comes at or before its start (all-day compares
 *  days: a one-day event ends on the day it starts). */
export function endsBeforeStart(form: CalendarFormValues): boolean {
  if (form.allDay) return form.endDay < form.startDay;
  const minutes = formMinutes(form);
  return minutes !== null && minutes <= 0;
}

/** The month ("YYYY-MM") `count` months after `month`. */
export function addMonths(month: string, count: number): string {
  const [year, m] = month.split("-").map(Number);
  const index = year * 12 + (m - 1) + count;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

/** The first day of the week for the device's locale: 1 (Monday) where the
 *  engine knows the locale starts weeks on Monday, else 0 (Sunday). */
export function localeWeekStart(locale?: string): number {
  try {
    const Locale = (Intl as any).Locale;
    if (!Locale) return 0;
    const tag = new Locale(locale ?? Intl.DateTimeFormat().resolvedOptions().locale);
    const info = tag.getWeekInfo?.() ?? tag.weekInfo;
    if (typeof info?.firstDay === "number") return info.firstDay % 7;
  } catch {
    // Engines without week info fall through to Sunday.
  }
  return 0;
}

/** The device's first weekday, one value for every calendar grid in the app
 *  (the week strip, the month grid and the composer's date picker). */
export const WEEK_START = localeWeekStart();
