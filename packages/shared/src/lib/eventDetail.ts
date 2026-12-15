import type { Calendar, CalendarEvent } from "./calendarTypes";
import { eventDuration, writableCalendar } from "./calendar";

// What an event's detail view derives from the row, shared by any surface
// that shows one: who is coming, whether the person can answer, the email
// the invitation came in, and the notes as safe styled text.

type Guest = CalendarEvent["attendees"][number];

export type GuestReplies = {
  accepted: number;
  tentative: number;
  declined: number;
  needsAction: number;
};

/** How the guests have answered, counted. */
export function guestReplies(attendees: Guest[]): GuestReplies {
  const count: GuestReplies = { accepted: 0, tentative: 0, declined: 0, needsAction: 0 };
  for (const guest of attendees) {
    const key = (guest.response_status ?? "needsAction") as keyof GuestReplies;
    if (key in count) count[key] += 1;
    else count.needsAction += 1;
  }
  return count;
}

/** "3 yes · 1 maybe · 2 awaiting", skipping zeros. */
export function guestRepliesLine(replies: GuestReplies): string {
  return [
    replies.accepted && `${replies.accepted} yes`,
    replies.tentative && `${replies.tentative} maybe`,
    replies.declined && `${replies.declined} no`,
    replies.needsAction && `${replies.needsAction} awaiting`,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Whether the guest list says anything: an event whose only attendee is the
 *  person themselves (their own event, no one invited) has no guests to show. */
export function eventHasGuests(attendees: Guest[]): boolean {
  return attendees.some((g) => !g.self);
}

/** Guests with the organizer first, then the person, then everyone else in
 *  the order Google gave. */
export function sortedGuests(attendees: Guest[]): Guest[] {
  return attendees
    .map((guest, index) => ({ guest, index }))
    .sort(
      (a, b) =>
        Number(!!b.guest.organizer) - Number(!!a.guest.organizer) ||
        Number(!!b.guest.self) - Number(!!a.guest.self) ||
        a.index - b.index,
    )
    .map(({ guest }) => guest);
}

/** Whether the person can answer this invitation: they are a guest (not the
 *  organizer) on a calendar they can write to. */
export function canRespondToEvent(
  event: Pick<CalendarEvent, "organizer" | "attendees">,
  calendar: Calendar | undefined,
): boolean {
  return (
    !!calendar &&
    writableCalendar(calendar) &&
    !event.organizer?.self &&
    event.attendees.some((guest) => guest.self && !guest.organizer)
  );
}

// ————— the invitation email —————

type ThreadLike = {
  _id: string;
  account_id: string;
  subject: string;
  participants: Array<{ email: string }>;
  last_at: number;
  deleted?: boolean;
};

const INVITE_PREFIX =
  /^\s*(?:re|fwd?|aw|sv|(?:updated |new )?invitation(?: from google calendar)?|accepted|declined|tentatively accepted|(?:new|updated|cancell?ed) event|event (?:updated|cancell?ed)|invitation updated)\s*(?:\([^)]*\))?\s*:\s*/i;
// Google's invitation subjects end "@ Wed Dec 17, 2025 10am - 11am (PST) (me@x.com)".
const INVITE_WHEN = /\s+@\s+\S.*$/;

function normalized(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

/** A subject with its reply and invitation prefixes and its "@ when" tail
 *  taken off, lowercased: what is left is the event's title. */
export function inviteSubjectTitle(subject: string): { title: string; invite: boolean } {
  let text = subject;
  let invite = false;
  for (let i = 0; i < 4; i++) {
    const match = INVITE_PREFIX.exec(text);
    if (!match) break;
    if (!/^\s*(re|fwd?|aw|sv)\s*:/i.test(match[0])) invite = true;
    text = text.slice(match[0].length);
  }
  if (INVITE_WHEN.test(text)) {
    invite = true;
    text = text.replace(INVITE_WHEN, "");
  }
  return { title: normalized(text), invite };
}

/** The email this event came in or was discussed in: a thread in the same
 *  mailbox whose subject is the event's title, either as a calendar
 *  invitation or with the organizer or a guest on it. The latest wins. */
export function eventThread<T extends ThreadLike>(
  threads: Record<string, T>,
  event: Pick<CalendarEvent, "account_id" | "summary" | "organizer" | "attendees">,
): T | undefined {
  const title = normalized(event.summary ?? "");
  if (title.length < 3) return undefined;
  const people = new Set(
    [event.organizer?.email, ...event.attendees.filter((g) => !g.self).map((g) => g.email)]
      .filter((email): email is string => !!email)
      .map((email) => email.toLowerCase()),
  );
  let best: T | undefined;
  for (const id in threads) {
    const thread = threads[id];
    if (thread.deleted || thread.account_id !== event.account_id) continue;
    const subject = inviteSubjectTitle(thread.subject ?? "");
    if (subject.title !== title) continue;
    const withPeople = thread.participants?.some((p) => people.has(p.email.toLowerCase()));
    if (!subject.invite && !withPeople) continue;
    if (!best || thread.last_at > best.last_at) best = thread;
  }
  return best;
}

// ————— notes —————

export type NotesRun = {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  /** Only http(s) and mailto links survive. */
  href?: string;
};

export type NotesBlock = {
  runs: NotesRun[];
  /** Set on a list item: its marker ("•" or "3.") and nesting depth. */
  marker?: string;
  depth: number;
};

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  "#39": "'",
};

function decode(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (whole, name: string) => {
    const lower = name.toLowerCase();
    if (lower in ENTITIES) return ENTITIES[lower];
    const code = lower.startsWith("#x")
      ? parseInt(lower.slice(2), 16)
      : lower.startsWith("#")
        ? parseInt(lower.slice(1), 10)
        : NaN;
    return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : whole;
  });
}

/** A link a notes run may carry: web and mail links, nothing else. */
export function safeNotesHref(href: string | undefined): string | undefined {
  const value = href?.trim();
  if (!value) return undefined;
  return /^(https?:\/\/|mailto:|tel:)[^\s"'<>]+$/i.test(value) ? value : undefined;
}

// Web links, email addresses, and phone numbers of ten digits or more
// ("(718) 635-2316", "+1 415 555 0100") in running text.
const LINK_IN_TEXT =
  /\bhttps?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]|[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}|(?<![\w/=])\+?\(?\d[\d\s().-]{8,}\d(?![\w/])/gi;

function textHref(match: string): string | undefined {
  if (/^https?:/i.test(match)) return match;
  if (match.includes("@")) return `mailto:${match}`;
  const digits = match.replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 15) return undefined;
  return `tel:${match.trim().startsWith("+") ? "+" : ""}${digits}`;
}

/** Splits plain text into runs, turning bare links, addresses and phone
 *  numbers into links. */
function linkify(run: NotesRun): NotesRun[] {
  if (run.href) return [run];
  const out: NotesRun[] = [];
  let last = 0;
  for (const match of run.text.matchAll(LINK_IN_TEXT)) {
    const href = textHref(match[0]);
    if (!href) continue;
    const at = match.index ?? 0;
    if (at > last) out.push({ ...run, text: run.text.slice(last, at) });
    out.push({ ...run, text: match[0], href });
    last = at + match[0].length;
  }
  if (last < run.text.length) out.push({ ...run, text: run.text.slice(last) });
  return out.length ? out : [run];
}

// Google Meet appends its join block between these rules.
const MEET_RULE = /^-::~[:~]*::-$/;

const LOOKS_HTML = /<\/?(?:a|b|strong|i|em|u|br|p|div|span|ul|ol|li)\b[^>]*>/i;
const BLOCK_TAGS = new Set(["p", "div", "br", "li", "ul", "ol", "h1", "h2", "h3", "h4", "tr", "table"]);

/**
 * Event notes as styled text blocks, for a surface without a DOM. Google
 * Calendar stores notes as plain text or as the small HTML subset its editor
 * writes (bold, links, lists, line breaks); both come out as paragraphs of
 * runs. Nothing in the notes is ever executed: tags only set style, links
 * keep only web and mail addresses, and anything else is dropped to text.
 */
export function notesBlocks(text: string): NotesBlock[] {
  const blocks: NotesBlock[] = [];
  let current: NotesBlock = { runs: [], depth: 0 };
  const flush = () => {
    const runs = current.runs
      .flatMap(linkify)
      .filter((run) => run.text.length > 0);
    // Trim the block's outer whitespace across its runs.
    if (runs.length) {
      runs[0] = { ...runs[0], text: runs[0].text.replace(/^\s+/, "") };
      const end = runs.length - 1;
      runs[end] = { ...runs[end], text: runs[end].text.replace(/\s+$/, "") };
    }
    const kept = runs.filter((run) => run.text.length > 0);
    const plain = kept.map((run) => run.text).join("");
    if (kept.length && !MEET_RULE.test(plain.trim())) blocks.push({ ...current, runs: kept });
    current = { runs: [], depth: current.depth };
  };

  if (!LOOKS_HTML.test(text)) {
    for (const line of decodeIfEscaped(text).split(/\r?\n/)) {
      current = { runs: [{ text: line }], depth: 0 };
      if (line.trim()) flush();
      else if (blocks.length && blocks[blocks.length - 1].runs.length) blocks.push({ runs: [], depth: 0 });
    }
    return collapseGaps(blocks);
  }

  const source = text
    .replace(/<(script|style|head|title)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "");
  const style = { bold: 0, italic: 0, underline: 0 };
  const links: Array<string | undefined> = [];
  const lists: Array<{ ordered: boolean; count: number }> = [];
  const tag = /<(\/?)([a-z][a-z0-9]*)\b([^>]*)>/gi;
  let last = 0;
  const pushText = (raw: string) => {
    const value = decode(raw.replace(/\s+/g, " "));
    if (!value) return;
    const href = links.length ? links[links.length - 1] : undefined;
    current.runs.push({
      text: value,
      ...(style.bold ? { bold: true } : {}),
      ...(style.italic ? { italic: true } : {}),
      ...(style.underline ? { underline: true } : {}),
      ...(href ? { href } : {}),
    });
  };
  for (const match of source.matchAll(tag)) {
    pushText(source.slice(last, match.index));
    last = (match.index ?? 0) + match[0].length;
    const closing = match[1] === "/";
    const name = match[2].toLowerCase();
    if (BLOCK_TAGS.has(name)) {
      if (name === "br") {
        // A line break inside a block starts a new line in the same block kind.
        const marker = current.marker;
        flush();
        if (marker) current.depth = Math.max(0, lists.length - 1);
        continue;
      }
      flush();
      if (name === "ul" || name === "ol") {
        if (closing) lists.pop();
        else lists.push({ ordered: name === "ol", count: 0 });
        current = { runs: [], depth: Math.max(0, lists.length - 1) };
      } else if (name === "li" && !closing) {
        const list = lists[lists.length - 1];
        if (list) list.count += 1;
        current = {
          runs: [],
          depth: Math.max(0, lists.length - 1),
          marker: list?.ordered ? `${list.count}.` : "•",
        };
      } else {
        current = { runs: [], depth: Math.max(0, lists.length - 1) };
      }
      continue;
    }
    const delta = closing ? -1 : 1;
    if (name === "b" || name === "strong") style.bold = Math.max(0, style.bold + delta);
    else if (name === "i" || name === "em") style.italic = Math.max(0, style.italic + delta);
    else if (name === "u") style.underline = Math.max(0, style.underline + delta);
    else if (name === "a") {
      if (closing) links.pop();
      else {
        const href = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(match[3]);
        links.push(safeNotesHref(decode(href?.[1] ?? href?.[2] ?? href?.[3] ?? "")));
      }
    }
  }
  pushText(source.slice(last));
  flush();
  return collapseGaps(blocks);
}

function decodeIfEscaped(text: string): string {
  return /&(amp|lt|gt|quot|nbsp|#\d+);/.test(text) ? decode(text) : text;
}

/** Drops leading, trailing and doubled empty blocks (blank lines). */
function collapseGaps(blocks: NotesBlock[]): NotesBlock[] {
  const out: NotesBlock[] = [];
  for (const block of blocks) {
    const empty = block.runs.length === 0;
    if (empty && (!out.length || out[out.length - 1].runs.length === 0)) continue;
    out.push(block);
  }
  while (out.length && out[out.length - 1].runs.length === 0) out.pop();
  return out;
}

/** The notes as plain text, for sharing and copying. */
export function notesPlainText(text: string): string {
  return notesBlocks(text)
    .map((block) =>
      block.runs.length
        ? `${"  ".repeat(block.depth)}${block.marker ? `${block.marker} ` : ""}${block.runs.map((r) => r.text).join("")}`
        : "",
    )
    .join("\n");
}

// ————— when —————

const DAY = 86_400_000;

/** Where an event's times are read: the device's zone and locale unless a
 *  test or caller names others. */
export type WhenOptions = { zone?: string; locale?: string };

function dateFormat(
  options: WhenOptions,
  withYear: boolean,
  utc: boolean,
  short = false,
): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat(options.locale, {
    weekday: short ? "short" : "long",
    month: short ? "short" : "long",
    day: "numeric",
    ...(withYear ? { year: "numeric" } : {}),
    timeZone: utc ? "UTC" : options.zone,
  });
}

function clockFormat(options: WhenOptions, zone = options.zone): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat(options.locale, { hour: "numeric", minute: "2-digit", timeZone: zone });
}

function yearIn(stamp: number, zone: string | undefined): number {
  return Number(new Intl.DateTimeFormat("en-US", { year: "numeric", timeZone: zone }).format(stamp));
}

/** An event's when in two lines, the way the detail view reads it. An
 *  all-day event's dates are UTC days with an exclusive end, so its last day
 *  is the one before `end`; a timed event reads in the device's zone. The
 *  year shows only when the event is not entirely in this year. */
export function eventWhen(
  event: Pick<CalendarEvent, "start" | "end" | "all_day">,
  now = Date.now(),
  options: WhenOptions = {},
): { date: string; time: string; duration?: string } {
  const zone = event.all_day ? "UTC" : options.zone;
  const thisYear = yearIn(now, options.zone);
  const endStamp = event.all_day ? Math.max(event.start, event.end - DAY) : event.end;
  const withYear = yearIn(event.start, zone) !== thisYear || yearIn(endStamp, zone) !== thisYear;
  const long = dateFormat(options, withYear, event.all_day);
  const short = dateFormat(options, withYear, event.all_day, true);
  const sameDay = long.format(event.start) === long.format(endStamp);
  if (event.all_day) {
    const days = Math.max(1, Math.round((event.end - event.start) / DAY));
    return sameDay
      ? { date: long.format(event.start), time: "All day" }
      : { date: `${short.format(event.start)} – ${short.format(endStamp)}`, time: `All day · ${days} days` };
  }
  const clock = clockFormat(options);
  if (sameDay) {
    const range = (clock as any).formatRange?.(event.start, event.end) as string | undefined;
    return {
      date: long.format(event.start),
      time: range ?? `${clock.format(event.start)} – ${clock.format(event.end)}`,
      duration: eventDuration(event),
    };
  }
  return {
    date: `${short.format(event.start)}, ${clock.format(event.start)} –`,
    time: `${short.format(event.end)}, ${clock.format(event.end)}`,
  };
}

/** UTC under any of its names. A calendar keeping it is almost always a
 *  default nobody chose (service and team calendars), so it gets no line. */
const UTC_ZONE = /^(Etc\/)?(UTC|UCT|Universal|Zulu|GMT|GMT[+-]0|Greenwich)$/;

/** "New York time" for a city zone; the bare abbreviation for a fixed
 *  offset ("GMT-5"), which names no place to keep time in. */
function zoneName(zone: string): string {
  const offset = /^(?:Etc\/)?(GMT|Greenwich)(?:([+-])(\d+))?$/.exec(zone);
  // Etc/GMT+5 is five hours behind GMT: the sign is inverted by convention.
  if (offset) return offset[3] && offset[3] !== "0" ? `GMT${offset[2] === "+" ? "-" : "+"}${offset[3]}` : "GMT";
  const city = zone.split("/").pop()?.replace(/_/g, " ") ?? zone;
  return `${city} time`;
}

/** "7:00 – 8:00 AM New York time" when the event's calendar keeps another
 *  zone than the device and the clock reads differently there; else null.
 *  A UTC calendar gets no line: the composer's time zone row covers it. */
export function calendarZoneLine(
  event: Pick<CalendarEvent, "start" | "end" | "all_day">,
  calendar: Pick<Calendar, "time_zone"> | undefined,
  options: WhenOptions = {},
): string | null {
  const zone = calendar?.time_zone;
  const device = options.zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (event.all_day || !zone || zone === device || UTC_ZONE.test(zone)) return null;
  try {
    const there = clockFormat(options, zone);
    const here = clockFormat(options, device);
    const range = [there.format(event.start), there.format(event.end)];
    if (range.join() === [here.format(event.start), here.format(event.end)].join()) return null;
    return `${range[0]} – ${range[1]} ${zoneName(zone)}`;
  } catch {
    return null;
  }
}

// ————— a failed write, in words —————

export type CalendarWriteFailure = {
  /** Which write failed, when the error says. */
  what: "create" | "edit" | "reply" | "delete" | null;
  /** One sentence naming the change Google didn't take. */
  title: string;
  /** What it means, when that adds something. */
  detail?: string;
  /** Sending it again could work (Google or the network had trouble, or the
   *  account needs reconnecting). A refusal (most 4xx) fails the same way
   *  every time: offer to discard the change instead. */
  retryable: boolean;
};

/** A calendar write's error as the person reads it. The server stores
 *  Google's raw failure ("Calendar PATCH /calendar/v3/… failed (400): Invalid
 *  start time."); this names the change and says whether retrying can help.
 *  `event` (the row as it stands, carrying the refused values) sharpens the
 *  wording: an invitation's PATCH is a reply, an all-day row's refused time
 *  is the switch to all day. */
export function calendarWriteFailure(
  message: string | undefined,
  event?: Pick<CalendarEvent, "all_day" | "organizer" | "attendees">,
): CalendarWriteFailure {
  const raw = (message ?? "").trim();
  const http = /\b(GET|POST|PUT|PATCH|DELETE)\b[^\n]*?failed \((\d{3})\)(?::\s*(.*))?/i.exec(raw);
  const method = http?.[1]?.toUpperCase();
  const status = http ? Number(http[2]) : undefined;
  const reason = (http?.[3] ?? raw).trim();
  const invitation =
    !!event && !event.organizer?.self && event.attendees.some((guest) => guest.self && !guest.organizer);
  const what: CalendarWriteFailure["what"] =
    method === "POST" ? "create" : method === "DELETE" ? "delete" : method === "PATCH" || method === "PUT" ? (invitation ? "reply" : "edit") : null;

  const refusedChange = (): string => {
    if (what === "create") return "Google didn’t add this event.";
    if (what === "delete") return "Google didn’t delete this event.";
    if (what === "reply") return "Google didn’t accept your reply.";
    if (/\b(start|end)\b.*\btime\b|time ?range|\bdates?\b/i.test(reason))
      return event?.all_day ? "Google didn’t accept changing this to an all-day event." : "Google didn’t accept the new time.";
    if (/attendee|guest/i.test(reason)) return "Google didn’t accept the guest list.";
    if (what === "edit") return "Google didn’t accept your change to this event.";
    return "Google didn’t accept your change.";
  };

  if (status !== undefined) {
    if (status >= 500 || status === 429 || status === 408)
      return {
        what,
        title: "Your change didn’t reach Google Calendar.",
        detail: status === 429 ? "Google asked to slow down. Try again in a minute." : "Google Calendar had a problem. Try again.",
        retryable: true,
      };
    if (status === 401)
      return { what, title: refusedChange(), detail: "Google signed this account out. Reconnect it, then try again.", retryable: true };
    // The event changed in Google at the same moment: a fresh send reads it again.
    if (status === 409 || status === 412)
      return { what, title: refusedChange(), detail: "It changed in Google Calendar at the same time.", retryable: true };
    if (status === 403)
      return { what, title: refusedChange(), detail: "Google says you can’t change this event.", retryable: false };
    if (status === 404 || status === 410)
      return { what, title: refusedChange(), detail: "It’s no longer in Google Calendar.", retryable: false };
    return { what, title: refusedChange(), retryable: false };
  }
  if (/no longer editable|no longer an invitation/i.test(raw))
    return { what, title: "Your change wasn’t saved.", detail: "You can no longer change this event.", retryable: false };
  // No HTTP status: the network, a crashed send, or an error already in words.
  return {
    what,
    title: "Your change didn’t reach Google Calendar.",
    detail: /pump|abandoned|fetch|network|timed? ?out/i.test(raw) || !raw ? undefined : raw.replace(/^Calendar catch-up:\s*/i, ""),
    retryable: true,
  };
}
