// Repeating events. Google keeps a series as one event with an RRULE and
// returns each occurrence as its own event (sync asks for singleEvents), with
// the id `<series id>_<original start>`. A series created here is expanded the
// same way at once, so every occurrence is on the timeline before Google has
// answered, and sync later updates those rows in place by id. Only rules this
// file expands exactly are accepted; anything else is refused, never guessed.

const DAY = 86_400_000;
const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const;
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

type Wall = { y: number; m: number; d: number; h: number; mi: number; s: number };

function zoneParts(at: number, timeZone: string): Wall {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric",
    hour: "numeric", minute: "numeric", second: "numeric",
  }).formatToParts(at);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return { y: get("year"), m: get("month"), d: get("day"), h: get("hour"), mi: get("minute"), s: get("second") };
}

/** UTC millis of a wall time in a zone. A time skipped by a spring-forward
 *  lands after the gap, as Google does. */
function zoned(wall: Wall, timeZone: string): number {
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
