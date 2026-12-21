// The editor's repeat setting, shared by the web and phone forms: how a
// series' rule reads as form fields, and the RRULE line the fields make
// (shared lib/recurrence parses and expands it the same way the server does).

import { localDateTime, utcDayStamp } from "./calendar";
import type { CalendarEvent } from "./calendarTypes";
import { type Rule, describeRecurrence, ruleLine, seriesRule, WEEKDAYS } from "./recurrence";

export type RepeatFreq = "none" | "daily" | "weekdays" | "weekly" | "monthly" | "yearly" | "keep";

export type RepeatForm = {
  /** "keep" is a series whose rule the editor cannot show (one set in
   *  Google with parts this app does not expand, or not read yet): saving
   *  leaves it as it is. */
  freq: RepeatFreq;
  interval: number;
  /** Weekly days, 0 = Sunday. */
  days: number[];
  ends: "never" | "on" | "after";
  /** The last day, inclusive, as YYYY-MM-DD. */
  until: string;
  count: number;
};

export const NO_REPEAT: RepeatForm = { freq: "none", interval: 1, days: [], ends: "never", until: "", count: 10 };

export const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const WEEKDAY_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** The weekday of a YYYY-MM-DD day, 0 = Sunday. */
export function weekdayOf(day: string): number {
  return new Date(utcDayStamp(day)).getUTCDay();
}

function ordinal(n: number): string {
  const tail = n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th";
  return `${n}${tail}`;
}

/** The repeat choices for an event starting on `startDay`, labelled the way
 *  a calendar offers them ("Weekly on Tuesday"). */
export function repeatChoices(startDay: string, days?: number[]): Array<{ value: RepeatFreq; label: string }> {
  const valid = Number.isFinite(utcDayStamp(startDay));
  const date = valid ? new Date(utcDayStamp(startDay)) : null;
  // Weekly names the days chosen, Monday first, once more than one is.
  const chosen = [...new Set(days ?? [])].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => WEEKDAY_LONG[d]);
  const weekly = chosen.length > 1
    ? `Weekly on ${chosen.slice(0, -1).join(", ")} and ${chosen[chosen.length - 1]}`
    : null;
  return [
    { value: "none", label: "Does not repeat" },
    { value: "daily", label: "Daily" },
    { value: "weekdays", label: "Every weekday (Mon to Fri)" },
    { value: "weekly", label: weekly ?? (date ? `Weekly on ${WEEKDAY_LONG[date.getUTCDay()]}` : "Weekly") },
    { value: "monthly", label: date ? `Monthly on the ${ordinal(date.getUTCDate())}` : "Monthly" },
    { value: "yearly", label: date ? `Yearly on ${date.toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" })}` : "Yearly" },
  ];
}

/** The unit a repeat counts in, for "Every 2 weeks". */
export function repeatUnit(freq: RepeatFreq, interval: number): string {
  const unit = freq === "daily" ? "day" : freq === "monthly" ? "month" : freq === "yearly" ? "year" : "week";
  return interval === 1 ? unit : `${unit}s`;
}

/** The form's repeat for an event: its series' rule, or none. */
export function repeatFormOf(event: CalendarEvent | undefined, startDay: string): RepeatForm {
  if (!event?.recurring_event_id) return { ...NO_REPEAT, days: [weekdayOf(startDay)] };
  const rule = seriesRule(event.series);
  if (!rule || !event.series) return { ...NO_REPEAT, freq: "keep" };
  return repeatFromRule(rule, event.series.all_day, startDay);
}

function repeatFromRule(rule: Rule, allDay: boolean, startDay: string): RepeatForm {
  const weekdays = rule.freq === "WEEKLY" && rule.interval === 1 && rule.byDay?.join(",") === "1,2,3,4,5";
  const freq: RepeatFreq = weekdays ? "weekdays"
    : rule.freq === "DAILY" ? "daily" : rule.freq === "WEEKLY" ? "weekly" : rule.freq === "MONTHLY" ? "monthly" : "yearly";
  const until = rule.until === undefined ? "" : allDay
    ? new Date(rule.until).toISOString().slice(0, 10)
    : new Date(rule.until).toLocaleDateString("en-CA");
  return {
    freq,
    interval: rule.interval,
    days: rule.byDay ?? [weekdayOf(startDay)],
    ends: rule.count ? "after" : rule.until !== undefined ? "on" : "never",
    until,
    count: rule.count ?? 10,
  };
}

/** Days moved with the start: a weekly series on just the old start's day
 *  follows the start to its new day. */
export function moveRepeatDays(repeat: RepeatForm, fromDay: string, toDay: string): RepeatForm {
  if (!Number.isFinite(utcDayStamp(fromDay)) || !Number.isFinite(utcDayStamp(toDay))) return repeat;
  const from = weekdayOf(fromDay);
  const to = weekdayOf(toDay);
  if (repeat.days.length === 1 && repeat.days[0] === from) return { ...repeat, days: [to] };
  if (repeat.freq !== "weekly" || repeat.days.length === 0) return { ...repeat, days: [to] };
  return repeat;
}

export type RepeatResult = { ok: true; lines: string[] | null | undefined } | { ok: false; error: string };

/**
 * The RRULE line the form makes: null when it does not repeat, undefined for
 * "keep". The error strings are written for the person.
 */
export function repeatLines(repeat: RepeatForm, startDay: string, allDay: boolean): RepeatResult {
  if (repeat.freq === "none") return { ok: true, lines: null };
  if (repeat.freq === "keep") return { ok: true, lines: undefined };
  if (!Number.isInteger(repeat.interval) || repeat.interval < 1 || repeat.interval > 99)
    return { ok: false, error: "Repeat every 1 to 99." };
  const start = weekdayOf(startDay);
  const rule: Rule = {
    freq: repeat.freq === "daily" ? "DAILY" : repeat.freq === "monthly" ? "MONTHLY" : repeat.freq === "yearly" ? "YEARLY" : "WEEKLY",
    interval: repeat.freq === "weekdays" ? 1 : repeat.interval,
  };
  if (repeat.freq === "weekdays") {
    if (start === 0 || start === 6) return { ok: false, error: "A weekday series has to start on a weekday." };
    rule.byDay = [1, 2, 3, 4, 5];
  } else if (repeat.freq === "weekly") {
    const days = [...new Set(repeat.days)].sort();
    if (!days.length) return { ok: false, error: "Choose at least one day of the week." };
    if (!days.includes(start)) return { ok: false, error: `Include ${WEEKDAY_LONG[start]}, the day it starts, or move the start.` };
    if (days.length > 1 || days[0] !== start) rule.byDay = days;
  }
  if (repeat.ends === "after") {
    if (!Number.isInteger(repeat.count) || repeat.count < 1 || repeat.count > 730)
      return { ok: false, error: "End after 1 to 730 times." };
    rule.count = repeat.count;
  } else if (repeat.ends === "on") {
    const day = utcDayStamp(repeat.until);
    if (!Number.isFinite(day)) return { ok: false, error: "Choose the day the repeat ends." };
    if (repeat.until < startDay) return { ok: false, error: "The repeat has to end on or after the day it starts." };
    rule.until = allDay ? day : localDateTime(repeat.until, "23:59");
  }
  return { ok: true, lines: [ruleLine(rule, allDay)] };
}

export function sameRepeat(a: RepeatForm, b: RepeatForm): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export { WEEKDAYS };

/** The form's repeat in words, for a summary chip: "Every week on Monday
 *  and Wednesday, 8 times". */
export function repeatLabel(repeat: RepeatForm, startDay: string): string {
  if (repeat.freq === "none") return "Does not repeat";
  if (repeat.freq === "keep") return "As set in Google Calendar";
  const made = repeatLines(repeat, startDay, true);
  if (!made.ok || !made.lines) return "Repeats";
  const start = utcDayStamp(startDay);
  return describeRecurrence({ recurrence: made.lines, start, end: start + 86_400_000, all_day: true });
}
