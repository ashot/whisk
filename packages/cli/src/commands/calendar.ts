import type { Command } from "commander";
import { randomUUID } from "crypto";
import { api } from "@mail/convex/convex/_generated/api";
import type {
  Calendar,
  CalendarEvent,
} from "@mail/shared/src/lib/calendarTypes";
import {
  addCalendarDays,
  editableEvent,
  eventOnDay,
  eventTimeLabel,
  freeSlots,
  localDayKey,
  safeCalendarUrl,
  utcDayStamp,
  withoutCopies,
} from "@mail/shared/src/lib/calendar";
import { drainDeltaPages } from "@mail/shared/src/store/deltaPages";
import { dispatch, scopeAccounts, sendingAccount, session } from "../mail";
import { query } from "../client";
import {
  dayKey,
  eventInput,
  eventPatch,
  findEvent,
  pickCalendar,
  repeatRule,
  rsvpResponse,
  type EditOptions,
  type EventOptions,
} from "../calendar";
import { accountOption, jsonOption } from "./shared";

type ReadOptions = { account?: string; json?: boolean };
type RangeOptions = ReadOptions & {
  from?: string;
  to?: string;
  days?: string;
  search?: string;
};

const MAX_DAYS = 120;

async function load(account?: string) {
  const accounts = scopeAccounts((await session()).accounts, account);
  const ids = new Set(accounts.map((a) => a._id));
  const [allCalendars, first] = await Promise.all([
    query(api.calendar.read.listCalendars, {}) as Promise<Calendar[]>,
    query(api.calendar.read.listEvents, {}),
  ]);
  const byId = new Map<string, CalendarEvent>();
  await drainDeltaPages(
    first,
    (since) => query(api.calendar.read.listEvents, { since }),
    (rows) => rows.forEach((row) => byId.set(row._id, row)),
  );
  const calendars = allCalendars.filter(
    (c) => !c.deleted && ids.has(c.account_id),
  );
  const calendarOf = (e: CalendarEvent) =>
    calendars.find(
      (c) =>
        c.account_id === e.account_id && c.google_id === e.calendar_google_id,
    );
  const events = withoutCopies([...byId.values()], allCalendars)
    .filter((e) => !e.deleted && calendarOf(e))
    .sort((a, b) => a.start - b.start || a._id.localeCompare(b._id));
  const emailOf = (id: string) => accounts.find((a) => a._id === id)?.email;
  return { accounts, calendars, events, calendarOf, emailOf };
}

type Loaded = Awaited<ReturnType<typeof load>>;

function status(event: CalendarEvent): string {
  return [
    event.my_response === "declined" ? " · Declined" : "",
    event.my_response === "tentative" ? " · Maybe" : "",
    event.my_response === "needsAction" ? " · Not answered" : "",
    event.write_error ? ` · Failed: ${event.write_error}` : "",
    !event.write_error && event.pending_outbound ? " · Pending" : "",
  ].join("");
}

function range(opts: RangeOptions, fallbackDays: number): string[] {
  const today = localDayKey(Date.now());
  const from = opts.from ? dayKey(opts.from) : today;
  const count = opts.to
    ? Math.round((utcDayStamp(dayKey(opts.to)) - utcDayStamp(from)) / 86_400_000) + 1
    : opts.days
      ? Number(opts.days)
      : fallbackDays;
  if (!Number.isInteger(count) || count < 1 || count > MAX_DAYS)
    throw new Error(`The range must cover 1 to ${MAX_DAYS} days, with --to on or after --from.`);
  return Array.from({ length: count }, (_, i) => addCalendarDays(from, i));
}

async function timeline(opts: RangeOptions, fallbackDays: number) {
  const days = range(opts, fallbackDays);
  const { events, calendarOf, emailOf } = await load(opts.account);
  const needle = opts.search?.toLowerCase();
  const rows = events.filter(
    (e) =>
      days.some((day) => eventOnDay(e, day)) &&
      (!needle ||
        [e.summary, e.location, e.description, ...e.attendees.map((a) => `${a.name ?? ""} ${a.email}`)]
          .join(" ")
          .toLowerCase()
          .includes(needle)),
  );
  if (opts.json) {
    console.log(JSON.stringify(rows, null, 2));
    return;
  }
  const today = localDayKey(Date.now());
  for (const day of days) {
    const onDay = rows.filter((e) => eventOnDay(e, day));
    if (!onDay.length && needle) continue;
    console.log(`\n${day}${day === today ? " · Today" : ""}`);
    for (const event of onDay)
      console.log(
        `  ${eventTimeLabel(event, day).padEnd(10)} ${event.summary || "Untitled event"}${status(event)}\n             ${calendarOf(event)?.summary ?? "Calendar"} · ${emailOf(event.account_id)} · ${event.google_id}`,
      );
    if (!onDay.length) console.log("  No events");
  }
  if (needle && !rows.length) console.log(`No events match "${opts.search}".`);
  console.log(
    "\nSynced calendars · times are local · whisk cal show <id> for details",
  );
}

function when(event: CalendarEvent): string {
  if (event.all_day) {
    const last = addCalendarDays(new Date(event.end).toISOString().slice(0, 10), -1);
    const first = new Date(event.start).toISOString().slice(0, 10);
    return first === last ? `${first} · All day` : `${first} – ${last} · All day`;
  }
  const f = new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  const t = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
  return localDayKey(event.start) === localDayKey(event.end - 1)
    ? `${f.format(event.start)} – ${t.format(event.end)}`
    : `${f.format(event.start)} – ${f.format(event.end)}`;
}

function describe(event: CalendarEvent, loaded: Loaded): string {
  const calendar = loaded.calendarOf(event);
  const link = safeCalendarUrl(event.conference_url);
  const lines = [
    `${event.summary || "Untitled event"}${status(event)}`,
    when(event),
    `${calendar?.summary ?? "Calendar"} · ${loaded.emailOf(event.account_id)}`,
    event.location ? `Location: ${event.location}` : "",
    link ? `Join: ${link}` : "",
    event.organizer
      ? `Organizer: ${event.organizer.name ? `${event.organizer.name} <${event.organizer.email}>` : event.organizer.email}${event.organizer.self ? " (you)" : ""}`
      : "",
    event.recurring || event.recurring_event_id ? "Repeats · edit and rm change this one; rm --series removes them all" : "",
    event.attendees.length
      ? `Guests:\n${event.attendees
          .map(
            (a) =>
              `  ${a.name ? `${a.name} <${a.email}>` : a.email}  ${a.response_status ?? "needsAction"}${a.self ? " (you)" : ""}${a.organizer ? " (organizer)" : ""}${a.optional ? " (optional)" : ""}`,
          )
          .join("\n")}`
      : "",
    event.description ? `\n${event.description}` : "",
    `\nid ${event.google_id}${calendar && editableEvent(event, calendar) ? " · editable" : ""}${event.html_link ? ` · ${event.html_link}` : ""}`,
  ];
  return lines.filter(Boolean).join("\n");
}

function queued(account: { provider?: string }, what = "Event") {
  return account.provider === "demo"
    ? `${what} saved in the demo calendar.`
    : `${what} queued for Google Calendar. whisk cal show <id> reports sync status.`;
}

async function target(id: string, opts: ReadOptions) {
  const loaded = await load(opts.account);
  const event = findEvent(loaded.events, id);
  const calendar = loaded.calendarOf(event)!;
  const account = loaded.accounts.find((a) => a._id === event.account_id)!;
  return { loaded, event, calendar, account };
}

export function registerCalendar(program: Command) {
  const cal = program
    .command("cal")
    .description("your calendar across every connected account: timeline, free time, add, edit, rsvp, rm")
    .addHelpText(
      "after",
      `
With no command, today's events. Times are local; flags before the command apply to it.
Event ids are the ids the timeline prints. One that is in two accounts needs --account.
Edit and rm work on events you organize, one occurrence at a time for a series; rm --series removes it all.
Rsvp answers invitations.

Examples:
  whisk cal week
  whisk cal list --from fri --days 3 --search standup
  whisk cal free tomorrow
  whisk cal add "Sync" --start "tue 2pm" --duration 45m --guests ada@x.org
  whisk cal add "Away" --start 2026-10-01 --end 2026-10-03 --all-day
  whisk cal add "Sitter" --start "mon 8am" --duration 4h --repeat weekly --on mo,we,fr --until 2027-05-29
  whisk cal add "Rent" --start 2027-01-01 --all-day --repeat monthly
  whisk cal edit <id> --start "wed 3pm" --add-guests bo@x.org
  whisk cal rsvp <id> maybe
  whisk cal rm <id> --yes
  whisk cal rm <id> --series`,
    );
  const rangeOptions = (cmd: Command) =>
    jsonOption(accountOption(cmd))
      .option("--from <day>", "first day: YYYY-MM-DD, today, tomorrow, fri, 2w…")
      .option("--to <day>", "last day, inclusive")
      .option("--days <n>", `number of days (up to ${MAX_DAYS})`)
      .option("--search <text>", "only events whose title, place, notes or guests match");
  rangeOptions(cal).action((opts: RangeOptions) => timeline(opts, 1));
  for (const [period, days, about] of [
    ["today", 1, "today’s events"],
    ["week", 7, "today and the next six days"],
    ["list", 14, "events in a range (default: the next 14 days)"],
  ] as const)
    rangeOptions(cal.command(period).description(about)).action(
      (opts: RangeOptions) => timeline({ ...cal.opts(), ...opts }, days),
    );
  jsonOption(
    accountOption(
      cal
        .command("calendars")
        .description("readable calendars and whether you can write to them"),
    ),
  ).action(async (opts: ReadOptions) => {
    opts = { ...cal.opts(), ...opts };
    const accounts = scopeAccounts((await session()).accounts, opts.account);
    const rows = (await query(api.calendar.read.listCalendars, {})).filter(
      (c) => !c.deleted && accounts.some((a) => a._id === c.account_id),
    );
    console.log(
      opts.json
        ? JSON.stringify(rows, null, 2)
        : rows
            .map(
              (c) =>
                `${c.google_id}  ${c.summary}  ${c.access_role}  ${accounts.find((a) => a._id === c.account_id)?.email}`,
            )
            .join("\n") || "No calendars. Connect Calendar in Whisk first.",
    );
  });
  cal
    .command("add <title>")
    .description("create an event; guests get an invitation from Google")
    .requiredOption(
      "--start <when>",
      "local date/time, ISO offset, or e.g. tomorrow 9am",
    )
    .option("--end <when>", "end time; exclusive YYYY-MM-DD for all-day events")
    .option("--duration <length>", "30m or 2h; defaults to 30m")
    .option("--all-day", "date-only start/end; defaults to one day")
    .option("--from <account>", "required with multiple connected accounts")
    .option("--calendar <id-or-name>", "writable calendar; primary by default")
    .option(
      "--guests <emails>",
      "comma-separated guest emails; sends invitations",
    )
    .option("--location <text>")
    .option("--notes <text>")
    .option("--repeat <how>", "daily, weekdays, weekly, monthly or yearly")
    .option("--every <n>", "every n days/weeks/months/years (default 1)")
    .option("--on <days>", "weekly on these days: mo,we,fr; the start must be one of them")
    .option("--until <day>", "last day it repeats, inclusive")
    .option("--count <n>", "how many times in all")
    .option("--rrule <rule>", "a raw rule instead: FREQ, INTERVAL, COUNT, UNTIL and weekly BYDAY")
    .option("--json")
    .action(
      async (
        title: string,
        opts: EventOptions & {
          from?: string;
          calendar?: string;
          json?: boolean;
        },
      ) => {
        opts = { ...cal.opts(), ...opts };
        const account = sendingAccount((await session()).accounts, opts.from);
        const calendars = (await query(
          api.calendar.read.listCalendars,
          {},
        )) as Calendar[];
        const input = eventInput(
          title,
          pickCalendar(calendars, account._id, opts.calendar),
          opts,
        );
        const rule = repeatRule(opts, input);
        const result = await dispatch("createEvent", {
          ...input,
          ...(rule
            ? { recurrence: [rule], time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone }
            : {}),
          client_id: randomUUID(),
        });
        console.log(
          opts.json
            ? JSON.stringify(result, null, 2)
            : `${queued(account, rule ? "Series" : "Event")}\nid ${result.google_id}${rule ? `\nRepeats: ${rule.slice(6)}` : ""}`,
        );
      },
    );

  jsonOption(
    accountOption(cal.command("show <id>").description("one event: time, place, join link, guests and their answers, notes")),
  ).action(async (id: string, opts: ReadOptions) => {
    opts = { ...cal.opts(), ...opts };
    const { loaded, event } = await target(id, opts);
    console.log(opts.json ? JSON.stringify(event, null, 2) : describe(event, loaded));
  });

  accountOption(
    cal
      .command("edit <id>")
      .description("change an event you organize; guests are notified by Google")
      .option("--title <text>")
      .option("--start <when>", "new start; the length is kept unless --end or --duration")
      .option("--end <when>", "new end; exclusive YYYY-MM-DD for all-day events")
      .option("--duration <length>", "30m or 2h")
      .option("--all-day", "make it all-day (needs a date-only --start)")
      .option("--timed", "make an all-day event timed (needs --start)")
      .option("--location <text>", "\"\" clears it")
      .option("--notes <text>", "\"\" clears it")
      .option("--guests <emails>", "replace the guest list")
      .option("--add-guests <emails>", "invite more people")
      .option("--remove-guests <emails>", "uninvite people")
      .option("--json"),
  ).action(async (id: string, opts: EditOptions & ReadOptions) => {
    opts = { ...cal.opts(), ...opts };
    const { event, calendar, account } = await target(id, opts);
    if (!editableEvent(event, calendar))
      throw new Error(
        "Only the organizer can change this event, on a writable calendar. whisk cal rsvp answers an invitation.",
      );
    const result = await dispatch("updateEvent", {
      account_id: event.account_id,
      calendar_google_id: event.calendar_google_id,
      google_id: event.google_id,
      patch: eventPatch(event, opts),
    });
    console.log(opts.json ? JSON.stringify(result, null, 2) : queued(account, "Change"));
  });

  accountOption(
    cal
      .command("rm <id>")
      .alias("delete")
      .description("delete an event you organize; guests get a cancellation")
      .option("--series", "a repeating event: delete every occurrence, past and future")
      .option("--yes", "confirm when guests will be told it is cancelled")
      .option("--json"),
  ).action(async (id: string, opts: ReadOptions & { yes?: boolean; series?: boolean }) => {
    opts = { ...cal.opts(), ...opts };
    const { event, calendar, account } = await target(id, opts);
    if (opts.series && !event.recurring_event_id)
      throw new Error("That event does not repeat; drop --series.");
    if (!editableEvent(event, calendar))
      throw new Error(
        "Only the organizer can delete this event. To leave someone else’s event: whisk cal rsvp <id> no",
      );
    const others = event.attendees.filter((a) => !a.self && !a.organizer);
    if (others.length && !opts.yes)
      throw new Error(
        `${others.length} guest${others.length === 1 ? "" : "s"} will get a cancellation. Add --yes to delete.`,
      );
    const result = await dispatch("deleteEvent", {
      account_id: event.account_id,
      calendar_google_id: event.calendar_google_id,
      google_id: event.google_id,
      ...(opts.series ? { series: true } : {}),
    });
    console.log(
      opts.json
        ? JSON.stringify(result, null, 2)
        : opts.series
          ? `${queued(account, "Series deletion")}\n${result.occurrences} occurrence${result.occurrences === 1 ? "" : "s"} removed here.`
          : queued(account, "Deletion"),
    );
  });

  accountOption(
    cal
      .command("rsvp <id> <answer>")
      .description("answer an invitation: yes, maybe or no")
      .option("--json"),
  ).action(async (id: string, answer: string, opts: ReadOptions) => {
    opts = { ...cal.opts(), ...opts };
    const response = rsvpResponse(answer);
    const { event, account } = await target(id, opts);
    if (event.organizer?.self || !event.attendees.some((a) => a.self && !a.organizer))
      throw new Error("That event is not an invitation to you.");
    const result = await dispatch("rsvpEvent", {
      account_id: event.account_id,
      calendar_google_id: event.calendar_google_id,
      google_id: event.google_id,
      response,
    });
    console.log(opts.json ? JSON.stringify(result, null, 2) : queued(account, "Reply"));
  });

  jsonOption(
    accountOption(
      cal
        .command("free [day]")
        .description("open time between 9:00 and 18:00 on a day (default today), across every calendar"),
    ),
  ).action(async (day: string | undefined, opts: ReadOptions) => {
    opts = { ...cal.opts(), ...opts };
    const key = dayKey(day ?? "today");
    const { events } = await load(opts.account);
    const slots = freeSlots(events, key);
    if (opts.json) {
      console.log(JSON.stringify(slots.map((s) => ({ ...s, start_iso: new Date(s.start).toISOString(), end_iso: new Date(s.end).toISOString() })), null, 2));
      return;
    }
    const t = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
    console.log(
      `${key}\n${slots.map((s) => `  ${t.format(s.start)} – ${t.format(s.end)}`).join("\n") || "  No free time between 9:00 and 18:00"}`,
    );
  });

  jsonOption(
    accountOption(cal.command("retry").description("resend calendar changes that failed")),
  ).action(async (opts: ReadOptions) => {
    opts = { ...cal.opts(), ...opts };
    const accounts = scopeAccounts((await session()).accounts, opts.account);
    const results = [];
    for (const account of accounts)
      results.push({ account: account.email, ...(await dispatch("retryCalendarWrites", { account_id: account._id })) });
    console.log(
      opts.json
        ? JSON.stringify(results, null, 2)
        : results.map((r) => `${r.account}: ${r.retried} retried`).join("\n"),
    );
  });
}
