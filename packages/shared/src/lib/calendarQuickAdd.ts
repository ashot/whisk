import { addCalendarDays, localDayKey, localDayStart, utcDayStamp } from "./calendar";

// A new event typed as a sentence: "Lunch with Sam at Tartine tomorrow
// 1pm", "standup mon 9:30-9:45", "Flight to SFO dec 28 all day",
// "1:1 with ana@x.com fri 3pm for 30 min". Runs on the device, so it works
// offline and answers on every keystroke. The words it reads as a time,
// a place or guests come out of the title; everything else is the title.

export type QuickEvent = {
  summary: string;
  start: number;
  end: number;
  all_day: boolean;
  location?: string;
  attendees: string[];
  /** Whether the text named a day, a time, or both. When it names
   *  neither, the event lands at the next free-looking hour. */
  saidDay: boolean;
  saidTime: boolean;
};

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const WEEKDAY = "(sunday|sun|monday|mon|tuesday|tues|tue|wednesday|wed|thursday|thurs|thur|thu|friday|fri|saturday|sat)";
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
const CLOCK = "(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm|a|p)?";
const CLOCK_WORD = `(?:noon|midday|midnight|${CLOCK})`;

/** Default lengths, by what the title says the event is. */
function defaultMinutes(title: string): number {
  if (/\b(call|standup|stand-up|check-?in|sync|1:1|chat)\b/i.test(title)) return 30;
  if (/\b(dinner|lunch|movie|party|game)\b/i.test(title)) return 90;
  return 60;
}

/** When a title implies an hour and no time is given. */
function impliedHour(title: string): number | null {
  if (/\bbreakfast\b/i.test(title)) return 8.5;
  if (/\bbrunch\b/i.test(title)) return 11;
  if (/\blunch\b/i.test(title)) return 12;
  if (/\bdinner\b/i.test(title)) return 19;
  if (/\bdrinks\b/i.test(title)) return 18;
  return null;
}

type Clock = { hour: number; minute: number; meridiem: "am" | "pm" | null };

function readClock(text: string): Clock | null {
  const word = text.trim().toLowerCase();
  if (word === "noon" || word === "midday") return { hour: 12, minute: 0, meridiem: "pm" };
  if (word === "midnight") return { hour: 0, minute: 0, meridiem: "am" };
  const match = word.match(new RegExp(`^${CLOCK}$`));
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2] ?? 0);
  if (hour > 23 || minute > 59) return null;
  const meridiem = match[3] ? (match[3][0] === "a" ? "am" : "pm") : null;
  if (meridiem && (hour === 0 || hour > 12)) return null;
  return { hour, minute, meridiem };
}

/** Minutes from midnight. A bare hour from 1 to 7 is afternoon: nobody
 *  types "meet at 3" for 3 AM. */
function clockMinutes({ hour, minute, meridiem }: Clock): number {
  let h = hour;
  if (meridiem === "pm" && h < 12) h += 12;
  if (meridiem === "am" && h === 12) h = 0;
  if (!meridiem && h >= 1 && h <= 7) h += 12;
  return h * 60 + minute;
}

export function parseQuickEvent(text: string, now: number = Date.now()): QuickEvent | null {
  let rest = ` ${text.trim()} `;
  if (!rest.trim()) return null;
  const today = localDayKey(now);
  /** Removes a match from what is left of the title. */
  const cut = (match: RegExpMatchArray) => {
    rest = rest.slice(0, match.index) + " " + rest.slice(match.index! + match[0].length);
  };
  const take = (pattern: RegExp): RegExpMatchArray | null => {
    const match = rest.match(pattern);
    if (match) cut(match);
    return match;
  };

  const attendees: string[] = [];
  let email: RegExpMatchArray | null;
  // Guests: email addresses. The title keeps a name in their place, so
  // "1:1 with ana@x.com" reads "1:1 with Ana".
  while ((email = rest.match(/[\s,(]([\w.+-]+@[\w-]+(?:\.[\w-]+)+)(?=[\s,)])/))) {
    attendees.push(email[1].toLowerCase());
    const first = email[1].split("@")[0].split(/[._+-]/)[0];
    const name = first ? first[0].toUpperCase() + first.slice(1) : "";
    rest = `${rest.slice(0, email.index)} ${name}${rest.slice(email.index! + email[0].length)}`;
  }

  // All day.
  let allDay = !!take(/\s(?:all[\s-]day)(?=\s)/i);

  // A time range: "3-4pm", "from 10 to 11:30", "9:30–9:45", "noon to 2".
  // Only one that reads clearly as clock times counts, so "2-3 people"
  // stays in the title.
  let startMinute: number | null = null;
  let endMinute: number | null = null;
  const explicit = (value: string) => /am|pm|a$|p$|:|noon|mid/i.test(value.trim());
  const rangePattern = new RegExp(
    `\\s(from\\s+|at\\s+)?(${CLOCK_WORD})\\s*(?:-|–|—|to|until|till)\\s*(${CLOCK_WORD})(?=[\\s,.])`,
    "gi",
  );
  for (const range of rest.matchAll(rangePattern)) {
    const a = readClock(range[2]);
    const b = readClock(range[6]);
    if (!a || !b || !(range[1] || explicit(range[2]) || explicit(range[6]))) continue;
    // "11-1pm" is 11 AM to 1 PM; "1-3pm" is 1 to 3 PM.
    if (!a.meridiem && b.meridiem) {
      const same = clockMinutes({ ...a, meridiem: b.meridiem });
      a.meridiem = same < clockMinutes(b) ? b.meridiem : b.meridiem === "pm" ? "am" : "pm";
    }
    startMinute = clockMinutes(a);
    endMinute = clockMinutes(b);
    while (endMinute <= startMinute) endMinute += 12 * 60;
    cut(range);
    break;
  }

  // A single time: "3pm", "at 3", "@ 9:30", "15:00", "noon".
  if (startMinute === null) {
    const singlePattern = new RegExp(`\\s(at\\s+|@\\s*)?(${CLOCK_WORD})(?=[\\s,.])`, "gi");
    for (const single of rest.matchAll(singlePattern)) {
      const clock = readClock(single[2]);
      if (!clock || !(single[1] || explicit(single[2]))) continue;
      startMinute = clockMinutes(clock);
      cut(single);
      break;
    }
  }

  // A length: "for 2 hours", "for 90 min", "for an hour", "for 1h30".
  let length: number | null = null;
  const forLength = take(
    /\sfor\s+(an?|half an|\d+(?:\.\d+)?)\s*(h|hrs?|hours?|m|mins?|minutes?)(?:\s*(\d{1,2}))?(?=[\s,.])/i,
  );
  if (forLength) {
    const amount = forLength[1].toLowerCase();
    const count = amount === "half an" ? 0.5 : amount.startsWith("a") ? 1 : Number(amount);
    const hours = forLength[2][0].toLowerCase() === "h";
    length = Math.round(count * (hours ? 60 : 1) + (forLength[3] ? Number(forLength[3]) : 0));
  }

  // The day.
  let day: string | null = null;
  const base = new Date(now);
  const relative = take(/\s(today|tonight|tomorrow|tmrw|tmr)(?=[\s,.])/i);
  if (relative) {
    const word = relative[1].toLowerCase();
    day = word === "today" || word === "tonight" ? today : addCalendarDays(today, 1);
    if (word === "tonight" && startMinute === null) startMinute = 19 * 60;
  }
  if (!day) {
    const named = take(new RegExp(`\\s(?:on\\s+)?(?:(next|this)\\s+)?${WEEKDAY}(?=[\\s,.])`, "i"));
    if (named) {
      const index = WEEKDAYS.indexOf(named[2].slice(0, 3).toLowerCase());
      const offset = (index - base.getDay() + 7) % 7;
      // "fri" is the coming Friday, today if it is Friday. "next fri" is
      // the coming one too, said on a Friday a week out.
      day = addCalendarDays(today, offset === 0 && named[1]?.toLowerCase() === "next" ? 7 : offset);
    }
  }
  if (!day) {
    const monthDay =
      take(new RegExp(`\\s(?:on\\s+)?${MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?(?=[\\s,.])`, "i")) ??
      null;
    const dayMonth = monthDay
      ? null
      : take(new RegExp(`\\s(?:on\\s+)?(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}(?=[\\s,.])`, "i"));
    const numeric = monthDay || dayMonth ? null : take(/\s(?:on\s+)?(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?(?=[\s,.])/);
    const iso = monthDay || dayMonth || numeric ? null : take(/\s(\d{4})-(\d{2})-(\d{2})(?=[\s,.])/);
    let month: number | null = null;
    let date: number | null = null;
    let year: number | null = null;
    if (monthDay) {
      month = MONTHS.indexOf(monthDay[1].slice(0, 3).toLowerCase());
      date = Number(monthDay[2]);
      year = monthDay[3] ? Number(monthDay[3]) : null;
    } else if (dayMonth) {
      month = MONTHS.indexOf(dayMonth[2].slice(0, 3).toLowerCase());
      date = Number(dayMonth[1]);
    } else if (numeric) {
      month = Number(numeric[1]) - 1;
      date = Number(numeric[2]);
      year = numeric[3] ? Number(numeric[3].length === 2 ? `20${numeric[3]}` : numeric[3]) : null;
    } else if (iso) {
      year = Number(iso[1]);
      month = Number(iso[2]) - 1;
      date = Number(iso[3]);
    }
    if (month !== null && date !== null && month >= 0 && month < 12 && date >= 1 && date <= 31) {
      const key = (y: number) => `${y}-${String(month! + 1).padStart(2, "0")}-${String(date).padStart(2, "0")}`;
      let y = year ?? base.getFullYear();
      // A date already past this year means next year.
      if (year === null && key(y) < today) y += 1;
      day = key(y);
    }
  }
  if (!day) {
    const inDays = take(/\sin\s+(\d+|a|one|two|three)\s+(days?|weeks?)(?=[\s,.])/i);
    if (inDays) {
      const words: Record<string, number> = { a: 1, one: 1, two: 2, three: 3 };
      const n = words[inDays[1].toLowerCase()] ?? Number(inDays[1]);
      day = addCalendarDays(today, n * (inDays[2].toLowerCase().startsWith("w") ? 7 : 1));
    }
  }
  if (!day && take(/\snext\s+week(?=[\s,.])/i)) {
    // The Monday after this week.
    day = addCalendarDays(today, ((8 - base.getDay()) % 7) || 7);
  }

  // A part of the day, when no clock time was given.
  const part = take(/\s(?:in\s+the\s+|this\s+)?(morning|afternoon|evening)(?=[\s,.])/i);
  if (part && startMinute === null)
    startMinute = { morning: 9, afternoon: 14, evening: 18 }[part[1].toLowerCase() as "morning"] * 60;

  // A place: "at Tartine", "@ Blue Bottle, Hayes St". Only a capitalised
  // word or an address counts, so "look at budget" stays a title.
  let location: string | undefined;
  const place = take(/\s(?:at|@)\s+([A-Z0-9][^@]*?)(?=\s+with\s|\s*$)/);
  if (place) location = place[1].replace(/[,.]+$/, "").trim();

  const summary =
    rest
      .replace(/\s+/g, " ")
      .replace(/\s(on|at|from|for|in|@)\s*$/i, "")
      .replace(/^\s*(on|at|from|for|@)\s/i, "")
      .replace(/[\s,–—-]+$/, "")
      .trim() || "New event";

  const saidDay = day !== null;
  const implied = impliedHour(summary);
  if (startMinute === null && implied !== null && !allDay) startMinute = implied * 60;
  const saidTime = startMinute !== null;
  if (!saidTime && saidDay && !implied) allDay = true;

  if (allDay) {
    const first = day ?? today;
    const start = utcDayStamp(first);
    return { summary, start, end: start + DAY, all_day: true, location, attendees, saidDay, saidTime: false };
  }

  if (startMinute === null) {
    // Nothing said about when: the next whole hour.
    const next = new Date(now);
    next.setMinutes(0, 0, 0);
    next.setHours(next.getHours() + 1);
    const start = next.getTime();
    const minutes = length ?? defaultMinutes(summary);
    return { summary, start, end: start + minutes * MINUTE, all_day: false, location, attendees, saidDay, saidTime };
  }
  let onDay = day ?? today;
  const stamp = (key: string, minute: number) => {
    const date = new Date(localDayStart(key));
    date.setMinutes(minute);
    return date.getTime();
  };
  // A time already past today, with no day said, means tomorrow.
  if (!day && stamp(onDay, startMinute) <= now) onDay = addCalendarDays(onDay, 1);
  const start = stamp(onDay, startMinute);
  const end =
    endMinute !== null ? stamp(onDay, endMinute) : start + (length ?? defaultMinutes(summary)) * MINUTE;
  return { summary, start, end, all_day: false, location, attendees, saidDay, saidTime };
}
