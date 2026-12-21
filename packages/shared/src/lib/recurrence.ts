// Repeating events. Google keeps a series as one event with an RRULE and
// returns each occurrence as its own event (sync asks for singleEvents), with
// the id `<series id>_<original start>`. A series created here is expanded the
// same way at once, so every occurrence is on the timeline before Google has
// answered, and sync later updates those rows in place by id. Only rules this
// file expands exactly are accepted; anything else is refused, never guessed.

const DAY = 86_400_000;
export const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const;
const MAX_COUNT = 730;

export type Rule = {
  freq: "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
  interval: number;
  count?: number;
  /** Last moment an occurrence may start, inclusive. */
  until?: number;
  /** Weekday indexes (0 = Sunday), WEEKLY only. */
  byDay?: number[];
};

export function parseRule(line: string, allDay: boolean): Rule {
  const body = line.replace(/^RRULE:/i, "").trim();
  if (!body || body.length > 300) throw new Error("Repeat rule is empty or too long");
  const parts = new Map<string, string>();
  for (const part of body.split(";")) {
    const [key, value] = part.split("=");
    if (!key || value === undefined || parts.has(key.toUpperCase())) throw new Error(`Repeat rule part "${part}" is not valid`);
    parts.set(key.toUpperCase(), value.toUpperCase());
  }
  for (const key of parts.keys()) {
    if (!["FREQ", "INTERVAL", "COUNT", "UNTIL", "BYDAY", "WKST"].includes(key)) throw new Error(`Repeat rules support FREQ, INTERVAL, COUNT, UNTIL and BYDAY, not ${key}`);
  }
  const freq = parts.get("FREQ");
  if (freq !== "DAILY" && freq !== "WEEKLY" && freq !== "MONTHLY" && freq !== "YEARLY") throw new Error("Repeat FREQ must be DAILY, WEEKLY, MONTHLY or YEARLY");
  if (parts.has("WKST") && parts.get("WKST") !== "MO") throw new Error("Repeat rules use weeks starting Monday");
  const interval = parts.has("INTERVAL") ? Number(parts.get("INTERVAL")) : 1;
  if (!Number.isInteger(interval) || interval < 1 || interval > 99) throw new Error("Repeat INTERVAL must be 1 to 99");
  const count = parts.has("COUNT") ? Number(parts.get("COUNT")) : undefined;
  if (count !== undefined && (!Number.isInteger(count) || count < 1 || count > MAX_COUNT)) throw new Error(`Repeat COUNT must be 1 to ${MAX_COUNT}`);
  if (count !== undefined && parts.has("UNTIL")) throw new Error("Use COUNT or UNTIL, not both");
  let until: number | undefined;
  const rawUntil = parts.get("UNTIL");
  if (rawUntil !== undefined) {
    const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})Z)?$/.exec(rawUntil);
    if (!m) throw new Error("Repeat UNTIL must be YYYYMMDD or YYYYMMDDTHHMMSSZ");
    if (allDay !== !m[4]) throw new Error(allDay ? "An all-day series ends on a date: UNTIL=YYYYMMDD" : "A timed series ends at a UTC time: UNTIL=YYYYMMDDTHHMMSSZ");
    until = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0));
    if (!Number.isFinite(until) || new Date(until).getUTCDate() !== +m[3]) throw new Error("Repeat UNTIL is not a real date");
  }
  let byDay: number[] | undefined;
  if (parts.has("BYDAY")) {
    if (freq !== "WEEKLY") throw new Error("BYDAY is supported on weekly repeats only");
    byDay = [...new Set(parts.get("BYDAY")!.split(",").map((d) => {
      const index = WEEKDAYS.indexOf(d as (typeof WEEKDAYS)[number]);
      if (index < 0) throw new Error(`Repeat BYDAY day "${d}" is not one of ${WEEKDAYS.join(",")}`);
      return index;
    }))].sort();
  }
  return { freq, interval, count, until, byDay };
}

/** The rule in the form Google stores, normalized. */
export function ruleLine(rule: Rule, allDay: boolean): string {
  const parts = [`FREQ=${rule.freq}`];
  if (rule.interval !== 1) parts.push(`INTERVAL=${rule.interval}`);
  if (rule.byDay) parts.push(`BYDAY=${rule.byDay.map((d) => WEEKDAYS[d]).join(",")}`);
  if (rule.count) parts.push(`COUNT=${rule.count}`);
  if (rule.until !== undefined) {
    const iso = new Date(rule.until).toISOString().replace(/[-:]/g, "");
    parts.push(`UNTIL=${allDay ? iso.slice(0, 8) : `${iso.slice(0, 15)}Z`}`);
  }
  return `RRULE:${parts.join(";")}`;
}

export type Wall = { y: number; m: number; d: number; h: number; mi: number; s: number };

export function zoneParts(at: number, timeZone: string): Wall {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric",
    hour: "numeric", minute: "numeric", second: "numeric",
  }).formatToParts(at);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return { y: get("year"), m: get("month"), d: get("day"), h: get("hour"), mi: get("minute"), s: get("second") };
}

/** UTC millis of a wall time in a zone. A time skipped by a spring-forward
 *  lands after the gap, as Google does. */
export function zoned(wall: Wall, timeZone: string): number {
  const guess = Date.UTC(wall.y, wall.m - 1, wall.d, wall.h, wall.mi, wall.s);
  const offset = (at: number) => {
    const p = zoneParts(at, timeZone);
    return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - at;
  };
  const first = guess - offset(guess);
  return guess - offset(first);
}

export function validTimeZone(timeZone: unknown): string {
  if (typeof timeZone !== "string" || !timeZone || timeZone.length > 64) throw new Error("A repeating timed event needs its time zone");
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
  } catch {
    throw new Error(`Unknown time zone ${timeZone}`);
  }
  return timeZone;
}

/** Calendar dates (UTC midnight stamps) the rule produces from `first`,
 *  in order, until `horizon` or the rule ends. `first` is always one. */
function dates(rule: Rule, first: number, horizon: number): number[] {
  const out: number[] = [];
  const day = new Date(first);
  const y = day.getUTCFullYear(), m = day.getUTCMonth(), d = day.getUTCDate();
  const weekStart = first - ((day.getUTCDay() + 6) % 7) * DAY;
  const weekdays = rule.byDay ?? [day.getUTCDay()];
  for (let step = 0; step < 5000; step++) {
    const n = step * rule.interval;
    const period =
      rule.freq === "DAILY" ? first + n * DAY
      : rule.freq === "WEEKLY" ? weekStart + n * 7 * DAY
      : rule.freq === "MONTHLY" ? Date.UTC(y, m + n, 1)
      : Date.UTC(y + n, m, 1);
    if (period > horizon) break;
    const candidates =
      rule.freq === "DAILY" ? [period]
      : rule.freq === "WEEKLY" ? weekdays.map((w) => period + ((w + 6) % 7) * DAY).sort((a, b) => a - b)
      : [Date.UTC(new Date(period).getUTCFullYear(), new Date(period).getUTCMonth(), d)].filter((at) => new Date(at).getUTCDate() === d);
    for (const c of candidates) if (c >= first) out.push(c);
  }
  return out;
}

export type Occurrence = { start: number; end: number; id_suffix: string };

/** Every occurrence of a series that overlaps [from, to), with the suffix
 *  Google gives each occurrence's id. The first occurrence is the series'
 *  own start, which must itself match the rule. */
export function expandSeries(
  series: { start: number; end: number; all_day: boolean; time_zone?: string },
  rule: Rule,
  from: number,
  to: number,
): Occurrence[] {
  const length = series.end - series.start;
  const zone = series.all_day ? "UTC" : validTimeZone(series.time_zone);
  const wall = series.all_day ? zoneParts(series.start, "UTC") : zoneParts(series.start, zone);
  const firstDate = Date.UTC(wall.y, wall.m - 1, wall.d);
  if (rule.byDay && !rule.byDay.includes(new Date(firstDate).getUTCDay())) {
    throw new Error(`The first occurrence must fall on one of the repeat days (${rule.byDay.map((d) => WEEKDAYS[d]).join(",")})`);
  }
  const horizon = Math.min(to, rule.until ?? Infinity) + 2 * DAY;
  const out: Occurrence[] = [];
  let n = 0;
  for (const date of dates(rule, firstDate, horizon)) {
    const day = new Date(date);
    const start = series.all_day ? date : zoned({ y: day.getUTCFullYear(), m: day.getUTCMonth() + 1, d: day.getUTCDate(), h: wall.h, mi: wall.mi, s: wall.s }, zone);
    if (rule.until !== undefined && start > rule.until) break;
    if (rule.count !== undefined && n >= rule.count) break;
    n++;
    if (start >= to) break;
    if (start + length <= from) continue;
    const iso = new Date(start).toISOString().replace(/[-:]/g, "");
    out.push({ start, end: start + length, id_suffix: series.all_day ? iso.slice(0, 8) : `${iso.slice(0, 15)}Z` });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Working with a series that already exists
// ---------------------------------------------------------------------------

/** What an occurrence row knows of its series: Google's recurrence lines
 *  and the first occurrence's times, read from the series event. */
export type SeriesInfo = {
  recurrence: string[];
  start: number;
  end: number;
  all_day: boolean;
  time_zone?: string;
};

export function sameSeries(a: SeriesInfo | undefined, b: SeriesInfo | undefined): boolean {
  if (!a || !b) return a === b;
  return a.start === b.start && a.end === b.end && a.all_day === b.all_day && (a.time_zone ?? "") === (b.time_zone ?? "") &&
    a.recurrence.length === b.recurrence.length && a.recurrence.every((line, i) => line === b.recurrence[i]);
}

/** The RRULE line among a series' recurrence lines (EXDATE and RDATE lines
 *  ride along untouched). */
export function rruleOf(lines: readonly string[] | undefined): string | undefined {
  return lines?.find((line) => /^RRULE:/i.test(line));
}

/** The series' rule when this file can expand it exactly, else null. */
export function seriesRule(series: Pick<SeriesInfo, "recurrence" | "all_day"> | undefined): Rule | null {
  const line = rruleOf(series?.recurrence);
  if (!line) return null;
  try {
    return parseRule(line, series!.all_day);
  } catch {
    return null;
  }
}

function stamp(ms: number, allDay: boolean): string {
  const iso = new Date(ms).toISOString().replace(/[-:]/g, "");
  return allDay ? iso.slice(0, 8) : `${iso.slice(0, 15)}Z`;
}

/** When an occurrence was first scheduled, from the id Google gives it
 *  (`<series id>_<UTC start>` or `_<date>`). A moved occurrence keeps its
 *  id, so this is where it sits in the series, not where it is now. */
export function originalStart(googleId: string, seriesId: string): number | undefined {
  if (!googleId.startsWith(`${seriesId}_`)) return undefined;
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})Z)?$/.exec(googleId.slice(seriesId.length + 1));
  if (!m) return undefined;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0));
}

/** The id Google gives the occurrence of `seriesId` first scheduled at `start`. */
export function occurrenceId(seriesId: string, start: number, allDay: boolean): string {
  return `${seriesId}_${stamp(start, allDay)}`;
}

function setRuleParts(line: string, edit: (parts: Map<string, string>) => void): string {
  const parts = new Map<string, string>();
  for (const part of line.replace(/^RRULE:/i, "").split(";")) {
    const [key, value] = part.split("=");
    if (key && value !== undefined) parts.set(key.toUpperCase(), value);
  }
  edit(parts);
  return `RRULE:${[...parts].map(([k, v]) => `${k}=${v}`).join(";")}`;
}

/** The series' recurrence lines ended just before `before` (an original
 *  start): its RRULE gets an UNTIL there in place of any COUNT or UNTIL.
 *  Works on every rule, including ones this file cannot expand. */
export function truncateRecurrence(lines: readonly string[], before: number, allDay: boolean): string[] {
  const until = allDay ? before - DAY : before - 1000;
  return lines.map((line) => /^RRULE:/i.test(line)
    ? setRuleParts(line, (parts) => {
        parts.delete("COUNT");
        parts.set("UNTIL", stamp(until, allDay));
      })
    : line);
}

/** A weekly rule's days moved by `days`, so a Monday and Wednesday series
 *  moved a day later runs Tuesday and Thursday. Other rules are unchanged. */
export function shiftRuleDays(line: string, days: number): string {
  const shift = ((days % 7) + 7) % 7;
  if (!shift || !/BYDAY=/i.test(line)) return line;
  return setRuleParts(line, (parts) => {
    const byDay = parts.get("BYDAY")!;
    if (!/^(SU|MO|TU|WE|TH|FR|SA)(,(SU|MO|TU|WE|TH|FR|SA))*$/i.test(byDay)) return;
    parts.set("BYDAY", byDay.split(",").map((d) => WEEKDAYS[(WEEKDAYS.indexOf(d.toUpperCase() as (typeof WEEKDAYS)[number]) + shift) % 7]).join(","));
  });
}

/** How many occurrences start before `before`, or null when the rule cannot
 *  be expanded here. */
export function occurrencesBefore(series: SeriesInfo, before: number): number | null {
  const rule = seriesRule(series);
  if (!rule) return null;
  return expandSeries(series, rule, -Infinity, before).filter((o) => o.start < before).length;
}

export type Times = { start: number; end: number; all_day: boolean };

function wallOf(at: number, allDay: boolean, zone: string): Wall {
  return allDay ? zoneParts(at, "UTC") : zoneParts(at, zone);
}

function dayNumber(wall: Wall): number {
  return Date.UTC(wall.y, wall.m - 1, wall.d) / DAY;
}

/** Days between where one occurrence was and where it is moved to, counted
 *  on the calendar (local days for timed events, dates for all day). */
export function dayShift(from: Times, to: Times, zone: string): number {
  return dayNumber(wallOf(to.start, to.all_day, zone)) - dayNumber(wallOf(from.start, from.all_day, zone));
}

/**
 * Moves `subject` (another occurrence, or the series' own first one) the way
 * one occurrence moved from `from` to `to`: the same number of days, to the
 * new time of day, at the new length. This is what "all events" or "this and
 * following" means for a change of time. `zone` is the series' time zone (a
 * timed series repeats in it).
 */
export function retime(subject: Times, from: Times, to: Times, zone: string): Times {
  const days = dayShift(from, to, zone);
  const base = wallOf(subject.start, subject.all_day, zone);
  const date = new Date((dayNumber(base) + days) * DAY);
  if (to.all_day) {
    const start = date.getTime();
    const lengthDays = Math.max(1, Math.round((to.end - to.start) / DAY));
    return { start, end: start + lengthDays * DAY, all_day: true };
  }
  const time = zoneParts(to.start, zone);
  const start = zoned({ y: date.getUTCFullYear(), m: date.getUTCMonth() + 1, d: date.getUTCDate(), h: time.h, mi: time.mi, s: time.s }, zone);
  return { start, end: start + (to.end - to.start), all_day: false };
}

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const ORDINAL = (n: number) => `${n}${n % 10 === 1 && n % 100 !== 11 ? "st" : n % 10 === 2 && n % 100 !== 12 ? "nd" : n % 10 === 3 && n % 100 !== 13 ? "rd" : "th"}`;

/** The series' rule as a person says it: "Every week on Monday and
 *  Wednesday, until May 29, 2027". Rules this file cannot expand read as
 *  "Repeats", since guessing at them would mislead. */
export function describeRecurrence(series: SeriesInfo | undefined): string {
  const rule = seriesRule(series);
  if (!series || !rule) return "Repeats";
  const zone = series.all_day ? "UTC" : series.time_zone ?? "UTC";
  const first = zoneParts(series.start, zone);
  const n = rule.interval;
  const unit = { DAILY: "day", WEEKLY: "week", MONTHLY: "month", YEARLY: "year" }[rule.freq];
  const weekdays = rule.byDay?.join(",") === "1,2,3,4,5";
  let text = weekdays && n === 1 ? "Every weekday" : n === 1 ? (rule.freq === "DAILY" ? "Every day" : `Every ${unit}`) : `Every ${n} ${unit}s`;
  if (rule.freq === "WEEKLY" && !(weekdays && n === 1)) {
    const days = (rule.byDay ?? [new Date(Date.UTC(first.y, first.m - 1, first.d)).getUTCDay()]).map((d) => DAY_NAMES[d]);
    text += ` on ${days.length > 1 ? `${days.slice(0, -1).join(", ")} and ${days[days.length - 1]}` : days[0]}`;
  } else if (rule.freq === "MONTHLY") text += ` on the ${ORDINAL(first.d)}`;
  else if (rule.freq === "YEARLY") text += ` on ${new Date(Date.UTC(first.y, first.m - 1, first.d)).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" })}`;
  if (rule.count) text += rule.count === 1 ? ", once" : `, ${rule.count} times`;
  else if (rule.until !== undefined) {
    text += `, until ${new Date(rule.until).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: series.all_day ? "UTC" : zone })}`;
  }
  return text;
}

/** The lines with any UNTIL written the way a series of this kind needs it
 *  (a date for all day, a UTC time for timed), keeping its last day. */
export function fitUntil(lines: readonly string[], allDay: boolean): string[] {
  return lines.map((line) => {
    const m = /UNTIL=(\d{8})(T\d{6}Z)?/i.exec(line);
    if (!m || allDay === !m[2]) return line;
    const date = Date.UTC(+m[1].slice(0, 4), +m[1].slice(4, 6) - 1, +m[1].slice(6, 8));
    return setRuleParts(line, (parts) => parts.set("UNTIL", allDay ? stamp(date, true) : stamp(date + DAY - 1000, false)));
  });
}
