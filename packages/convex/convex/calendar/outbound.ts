import { v } from "convex/values";
import { internalMutation, internalQuery, ActionCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import { Doc, Id } from "../_generated/dataModel";
import { hashToken } from "../lib/auth";
import { GmailApiError } from "../gmail/api";
import { EventWrite, GoogleEvent, ParsedEvent, conferenceUrl, deleteEvent, getEvent, insertEvent, listInstances, parseGoogleEvent, patchEvent, providerEventPatch, seriesInfoOf, toGoogleEventBody, toGoogleEventPatch } from "./api";
import { calendarFor, canEdit, eventFor, writable } from "./write";
import { WINDOW_FUTURE_MS, WINDOW_PAST_MS } from "./sync";
import { type SeriesEdit, planSeriesEdit } from "@mail/shared/src/lib/seriesPlan";
import { type Times, occurrenceId, truncateRecurrence } from "@mail/shared/src/lib/recurrence";

export type CalendarOp = (
  | { op: "insert"; client_id: string; calendar_google_id: string; input?: EventWrite }
  | { op: "patch"; calendar_google_id: string; google_id: string; patch: Record<string, unknown> }
  | { op: "rsvp"; calendar_google_id: string; google_id: string; response: string; series?: boolean }
  | { op: "delete"; calendar_google_id: string; google_id: string; series?: boolean }
  | ({ op: "series_patch" | "series_split" } & SeriesWrite)
  | { op: "series_truncate"; calendar_google_id: string; google_id: string; from: number }
) & { event_id?: Id<"events"> };

/** An edit of "all events" (series_patch) or "this and following"
 *  (series_split), as write.ts queued it: the opened occurrence's times
 *  before (`was`) and the fields changed. */
type SeriesWrite = {
  calendar_google_id: string;
  google_id: string;
  from: number;
  client_id: string;
  new_id: string;
  zone: string;
  was: Times;
  fields: Omit<SeriesEdit, "recurrence">;
  recurrence?: string[] | null;
};

const SERIES_OPS = new Set(["series_patch", "series_split", "series_truncate"]);

export async function runCalendarOutbound(ctx: Pick<ActionCtx, "runQuery" | "runMutation">, accountId: Id<"accounts">, accessToken: string, payload: CalendarOp): Promise<void> {
  const target = await ctx.runQuery(internal.calendar.outbound.eventForOp, {
    accountId, calendar_google_id: payload.calendar_google_id,
    google_id: payload.op === "insert" ? `local-event-${payload.client_id}` : payload.google_id,
  });
  if (!target) return;
  const { row, calendar } = target;
  if (payload.op === "rsvp") {
    const self = row.attendees.find(a => a.self && !a.organizer);
    if (!writable(calendar) || row.organizer?.self || !self) throw new Error("This event is no longer an invitation to you");
    if (row.deleted) return;
    await patchEvent(accessToken, calendar.google_id, row.google_id, {
      attendeesOmitted: true, attendees: [{ email: self.email, responseStatus: payload.response }],
    });
    if (payload.series) await readBackSeries(ctx, accountId, accessToken, calendar, [row.google_id]);
    return;
  }
  if (!canEdit(row, calendar, payload.op === "insert" || (payload.op === "delete" && payload.series) || (payload.op === "patch" && !!payload.patch.recurrence) || SERIES_OPS.has(payload.op))) throw new Error("This event is no longer editable by you");
  if (payload.op === "series_truncate") {
    const master = await getEvent(accessToken, calendar.google_id, payload.google_id);
    const info = seriesInfoOf(master);
    if (!info) throw new Error("This event no longer repeats in Google Calendar");
    if (payload.from <= info.start) await deleteSeriesAt(accessToken, calendar.google_id, payload.google_id);
    else await patchEvent(accessToken, calendar.google_id, payload.google_id, { recurrence: truncateRecurrence(info.recurrence, payload.from, info.all_day) }, master.etag);
    await readBackSeries(ctx, accountId, accessToken, calendar, [payload.google_id]);
    return;
  }
  if (payload.op === "series_patch" || payload.op === "series_split") {
    await writeSeries(accessToken, calendar.google_id, payload);
    await readBackSeries(ctx, accountId, accessToken, calendar, payload.op === "series_split" ? [payload.google_id, payload.new_id] : [payload.google_id]);
    return;
  }
  if (payload.op === "insert") {
    if (row.deleted) return;
    const googleId = row.google_id.startsWith("local-event-")
      ? await hashToken(`${accountId}:${calendar.google_id}:${payload.client_id}`) : row.google_id;
    let created;
    try {
      created = await insertEvent(accessToken, calendar.google_id, {
        id: googleId,
        ...toGoogleEventBody(payload.input ?? { ...row, attendees: row.attendees.map(a => a.email) }),
      });
    } catch (caught) {
      if (!(caught instanceof GmailApiError) || caught.status !== 409) throw caught;
      created = await getEvent(accessToken, calendar.google_id, googleId);
    }
    const parsed = parseGoogleEvent(created, calendar.google_id);
    if (!parsed) throw new Error("Google returned an invalid created event");
    await ctx.runMutation(internal.calendar.outbound.applyInsertResult, {
      accountId, client_id: payload.client_id, event: parsed, written_at: row.local_written_at,
    });
    return;
  }
  if (payload.op === "patch") {
    if (row.deleted) return;
    const body = toGoogleEventPatch(payload.patch);
    let etag: string | undefined;
    if (payload.patch.attendees !== undefined) {
      const remote = await getEvent(accessToken, calendar.google_id, row.google_id);
      etag = remote.etag;
      const wanted = payload.patch.attendees as string[];
      const roster = remote.attendees ?? [];
      body.attendees = [
        ...wanted.map(email => roster.find(a => a.email?.toLowerCase() === email.toLowerCase()) ?? { email }),
        ...roster.filter(a => a.resource && !wanted.some(email => email.toLowerCase() === a.email?.toLowerCase())),
      ];
    }
    await patchEvent(accessToken, calendar.google_id, row.google_id, body, etag);
    if (payload.patch.recurrence) await readBackSeries(ctx, accountId, accessToken, calendar, [row.google_id]);
    return;
  }
  await deleteSeriesAt(accessToken, calendar.google_id, row.google_id);
}

async function deleteSeriesAt(accessToken: string, calendarId: string, googleId: string) {
  try {
    await deleteEvent(accessToken, calendarId, googleId);
  } catch (caught) {
    if (caught instanceof GmailApiError && [404, 410].includes(caught.status)) return;
    throw caught;
  }
}

/** Guests for a series write: the chosen addresses, keeping each one's
 *  existing entry (their reply) and any rooms booked. */
function roster(remote: GoogleEvent, wanted: string[]) {
  const existing = remote.attendees ?? [];
  return [
    ...wanted.map(email => existing.find(a => a.email?.toLowerCase() === email.toLowerCase()) ?? { email }),
    ...existing.filter(a => a.resource && !wanted.some(email => email.toLowerCase() === a.email?.toLowerCase())),
  ];
}

/**
 * Sends an "all events" or "this and following" edit. The change is worked
 * out again here against Google's copy of the series (the same plan the app
 * and write.ts applied to their rows), so a series changed in Google since
 * is changed from where it is now. A split creates the new series first,
 * under an id fixed by the write, then ends the old one; a retry after
 * either step finds it done.
 */
async function writeSeries(accessToken: string, calendarId: string, op: SeriesWrite & { op: "series_patch" | "series_split" }) {
  const master = await getEvent(accessToken, calendarId, op.google_id);
  const info = seriesInfoOf(master);
  if (!info) throw new Error("This event no longer repeats in Google Calendar");
  const scope = op.op === "series_split" ? "following" : "all";
  const target = {
    google_id: occurrenceId(op.google_id, op.from, info.all_day), recurring_event_id: op.google_id,
    ...op.was, summary: master.summary ?? "", attendees: [], series: info,
  };
  const edit: SeriesEdit = { ...op.fields, ...(op.recurrence !== undefined ? { recurrence: op.recurrence } : {}) };
  const plan = planSeriesEdit(target, [], scope, edit, { clientId: op.client_id, newSeriesId: op.new_id, zone: op.zone, window: [op.from, op.from] });
  const { start: _s, end: _e, all_day: _a, attendees, ...text } = op.fields;
  const times = plan.single ?? plan.next;
  const moved = op.fields.start !== undefined || op.fields.end !== undefined || op.fields.all_day !== undefined;
  const write: Partial<EventWrite> = {
    ...text,
    ...(times && (moved || scope === "following" || plan.single)
      ? { start: times.start, end: times.end, all_day: times.all_day, time_zone: times.all_day ? undefined : plan.next?.time_zone ?? info.time_zone ?? op.zone }
      : {}),
  };
  const body = toGoogleEventPatch(write);
  if (attendees !== undefined) body.attendees = roster(master, attendees);
  if (plan.scope === "all") {
    if (plan.single) body.recurrence = [];
    else if (plan.next && JSON.stringify(plan.next.recurrence) !== JSON.stringify(info.recurrence)) body.recurrence = plan.next.recurrence;
    await patchEvent(accessToken, calendarId, op.google_id, body, master.etag);
    return;
  }
  if (!plan.single && !plan.next) throw new Error("This repeat rule can’t be split here. Change this and following events in Google Calendar.");
  const fresh: Record<string, unknown> = {
    id: op.new_id,
    summary: master.summary, description: master.description, location: master.location,
    attendees: (master.attendees ?? []).map(({ email, displayName, optional, resource }) => ({ email, displayName, optional, resource })),
    ...toGoogleEventBody(write),
    ...(attendees !== undefined ? { attendees: body.attendees } : {}),
    ...(plan.single ? {} : { recurrence: plan.next!.recurrence }),
  };
  try {
    await insertEvent(accessToken, calendarId, fresh);
  } catch (caught) {
    if (!(caught instanceof GmailApiError) || caught.status !== 409) throw caught;
  }
  await patchEvent(accessToken, calendarId, op.google_id, { recurrence: plan.truncated }, master.etag);
}

/** After a series write, Google's occurrences of each series replace the
 *  ones written locally, which may have guessed an id or a time. */
async function readBackSeries(ctx: Pick<ActionCtx, "runMutation">, accountId: Id<"accounts">, accessToken: string, calendar: Doc<"calendars">, seriesIds: string[]) {
  const now = Date.now();
  const from = calendar.window_start ?? now - WINDOW_PAST_MS;
  const to = calendar.window_end ?? now + WINDOW_FUTURE_MS;
  for (const seriesId of seriesIds) {
    let master: GoogleEvent | undefined;
    try {
      master = await getEvent(accessToken, calendar.google_id, seriesId);
    } catch (caught) {
      if (!(caught instanceof GmailApiError) || ![404, 410].includes(caught.status)) throw caught;
    }
    const raw = master && master.status !== "cancelled" && master.recurrence?.length
      ? await listInstances(accessToken, calendar.google_id, seriesId, from, to) : [];
    const events = raw.map(item => parseGoogleEvent(item, calendar.google_id)).filter((e): e is ParsedEvent => !!e);
    await ctx.runMutation(internal.calendar.outbound.applySeriesInstances, {
      accountId, calendar_google_id: calendar.google_id, series_id: seriesId, events,
      series: master ? seriesInfoOf(master) : undefined, window_start: from, window_end: to,
    });
  }
}

export const eventForOp = internalQuery({
  args: { accountId: v.id("accounts"), calendar_google_id: v.string(), google_id: v.string() },
  handler: async (ctx, args): Promise<{ row: Doc<"events">; calendar: Doc<"calendars"> } | null> => {
    const account = await ctx.db.get(args.accountId);
    if (!account) return null;
    const calendar = await calendarFor(ctx, account, args.calendar_google_id);
    const row = await eventFor(ctx, args.accountId, calendar.google_id, args.google_id);
    return row ? { row, calendar } : null;
  },
});

export const applyInsertResult = internalMutation({
  args: { accountId: v.id("accounts"), client_id: v.string(), event: v.any(), written_at: v.optional(v.number()) },
  handler: async (ctx, { accountId, client_id, event }) => {
    if (!await ctx.db.get(accountId) || !event) return { rekeyed: false };
    const local = await ctx.db.query("events").withIndex("by_account_client", q =>
      q.eq("account_id", accountId).eq("client_id", client_id)).unique();
    if (!local || local.calendar_google_id !== event.calendar_google_id) return { rekeyed: false };
    const synced = await ctx.db.query("events").withIndex("by_account_google", q =>
      q.eq("account_id", accountId).eq("calendar_google_id", event.calendar_google_id).eq("google_id", event.google_id)).unique();
    if (synced && synced._id !== local._id) {
      await ctx.db.patch(synced._id, { google_id: `superseded-${synced._id}`, deleted: true, updated_at: Date.now() });
    }
    await ctx.db.patch(local._id, {
      google_id: event.google_id, ical_uid: event.ical_uid, html_link: event.html_link,
      native_conference_url: event.native_conference_url,
      conference_url: conferenceUrl({ id: event.google_id, hangoutLink: event.native_conference_url, location: local.location, description: local.description }), updated_at: Date.now(),
    });
    return { rekeyed: true };
  },
});

/** One series' occurrences as Google has them now: each is written over the
 *  local row of the same id, local rows Google does not list go, and every
 *  row carries the series' rule. A row with a write of its own still queued
 *  is left for that write. */
export const applySeriesInstances = internalMutation({
  args: {
    accountId: v.id("accounts"), calendar_google_id: v.string(), series_id: v.string(),
    events: v.array(v.any()), series: v.optional(v.any()), window_start: v.number(), window_end: v.number(),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const rows = await ctx.db.query("events").withIndex("by_account_google", q =>
      q.eq("account_id", args.accountId).eq("calendar_google_id", args.calendar_google_id)
        .gt("google_id", `${args.series_id}_`).lt("google_id", `${args.series_id}_\uffff`)).collect();
    const byId = new Map(rows.map(row => [row.google_id, row]));
    const listed = new Set<string>();
    for (const parsed of args.events as ParsedEvent[]) {
      listed.add(parsed.google_id);
      const existing = byId.get(parsed.google_id);
      if (existing?.pending_outbound) continue;
      const gone = parsed.status === "cancelled" || parsed.end <= args.window_start || parsed.start >= args.window_end;
      if (gone) {
        if (existing && !existing.deleted) await ctx.db.patch(existing._id, { deleted: true, updated_at: now });
        continue;
      }
      const fields = { ...providerEventPatch(parsed), series: args.series };
      if (existing) await ctx.db.patch(existing._id, { ...fields, deleted: undefined, local_written_at: now, updated_at: now });
      else await ctx.db.insert("events", { account_id: args.accountId, ...fields, local_written_at: now, updated_at: now });
    }
    for (const row of rows) {
      if (listed.has(row.google_id) || row.deleted || row.pending_outbound) continue;
      await ctx.db.patch(row._id, { deleted: true, updated_at: now });
    }
    return { listed: listed.size };
  },
});
