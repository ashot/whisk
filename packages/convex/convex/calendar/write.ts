import { Doc, Id } from "../_generated/dataModel";
import { MutationCtx, QueryCtx } from "../_generated/server";
import { hashToken } from "../lib/auth";
import { enqueueOutbound, schedulePump } from "../lib/outbound";
import { hasCalendarScope } from "../gmail/oauth";
import { EventWrite, conferenceUrl } from "./api";
import { WINDOW_FUTURE_MS, WINDOW_PAST_MS, scheduleReconcile } from "./sync";
import { expandSeries, parseRule, ruleLine, validTimeZone } from "./recurrence";
import { type SeriesEdit, planMakeSeries, planSeriesDelete, planSeriesEdit } from "@mail/shared/src/lib/seriesPlan";
import { internal } from "../_generated/api";

type Ctx = Pick<MutationCtx, "db" | "scheduler">;
type ReadCtx = Pick<QueryCtx, "db">;

export function writable(calendar: Doc<"calendars">) {
  return !calendar.deleted && ["owner", "writer"].includes(calendar.access_role);
}

// An occurrence of a repeating event (recurring_event_id set) is its own row
// with its own Google id, and patching or deleting that id changes only that
// occurrence. The series master (recurring) is never synced as a row; one
// exists only for a series created or deleted here, so its outbound write has
// a row to target, and only those writes (series = true) may touch it.
export function canEdit(event: Doc<"events">, calendar: Doc<"calendars">, series = false) {
  return writable(calendar) && (series || !event.recurring) &&
    (event.organizer?.self === true || event.organizer?.email === calendar.google_id);
}

function boundedText(value: unknown, name: string, max: number, required = false): string {
  if (typeof value !== "string" || value.length > max || (required && !value.trim())) {
    throw new Error(`${name} must be ${required ? "nonempty and " : ""}at most ${max} characters`);
  }
  return value.trim();
}

export function validateEvent(input: Record<string, unknown>): EventWrite {
  const summary = boundedText(input.summary, "Title", 500, true);
  const { start, end, all_day } = input;
  if (typeof start !== "number" || typeof end !== "number" || !Number.isFinite(start) || !Number.isFinite(end) ||
      start < 0 || end > 253402300799999 || end <= start) throw new Error("Event times must be finite, ordered, and have a nonzero duration");
  if (typeof all_day !== "boolean") throw new Error("all_day must be a boolean");
  if (all_day && (start % 86400000 !== 0 || end % 86400000 !== 0)) throw new Error("All-day dates must be UTC midnight with an exclusive end date");
  const guests = input.attendees ?? [];
  if (!Array.isArray(guests) || guests.length > 100) throw new Error("At most 100 guests are supported");
  const attendees = guests.map((email) => {
    if (typeof email !== "string" || email.length > 254 || !/^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(email.trim())) throw new Error("Invalid guest email");
    return email.trim().toLowerCase();
  });
  return {
    summary, start, end, all_day,
    description: input.description === undefined ? undefined : boundedText(input.description, "Description", 20000),
    location: input.location === undefined ? undefined : boundedText(input.location, "Location", 1000),
    attendees: [...new Set(attendees)],
  };
}

export async function calendarFor(ctx: ReadCtx, account: Doc<"accounts">, googleId: unknown) {
  if (account.provider !== "demo" && !hasCalendarScope(account.scopes)) throw new Error("Reconnect this account to enable Calendar");
  if (typeof googleId !== "string" || !googleId) throw new Error("calendar_google_id is required");
  const calendar = await ctx.db.query("calendars").withIndex("by_account_google", q =>
    q.eq("account_id", account._id).eq("google_id", googleId)).unique();
  if (!calendar || calendar.deleted) throw new Error("No such calendar");
  return calendar;
}

export async function eventFor(ctx: ReadCtx, accountId: Id<"accounts">, calendarId: string, googleId: string) {
  if (googleId.startsWith("local-event-")) {
    const row = await ctx.db.query("events").withIndex("by_account_client", q =>
      q.eq("account_id", accountId).eq("client_id", googleId.slice(12))).unique();
    if (row?.calendar_google_id === calendarId) return row;
    return null;
  }
  return await ctx.db.query("events").withIndex("by_account_google", q =>
    q.eq("account_id", accountId).eq("calendar_google_id", calendarId).eq("google_id", googleId)).unique();
}

async function queue(ctx: Ctx, account: Doc<"accounts">, event: Doc<"events">, payload: Record<string, unknown>) {
  const id = await enqueueOutbound(ctx, account, "calendar", {
    ...payload, event_id: event._id, calendar_google_id: event.calendar_google_id,
  });
  await ctx.db.patch(event._id, {
    pending_outbound: account.provider === "demo" ? undefined : id,
    local_written_at: Math.max(Date.now(), (event.local_written_at ?? 0) + 1), updated_at: Date.now(),
  });
  if (account.provider !== "demo") await scheduleReconcile(ctx, (await ctx.db.get(event._id))!);
  await schedulePump(ctx, account);
}

// A new edit, reply or delete by the person supersedes their earlier writes
// to the same event that Google refused: those rows are closed as done, so
// the new write is not held behind them and the event no longer shows the
// old failure. A refused create is superseded only by a delete, because an
// edit of an event Google never received has nothing to patch.
// The new write may not touch what the refused one changed (a title-only
// edit after a refused time). Google's copy still puts it right: queue()
// schedules a read-back of the event that waits until the new write lands,
// then takes every field from Google (backend.test: "refused time, then a
// title-only edit").
async function supersedeFailedWrites(ctx: Ctx, account: Doc<"accounts">, event: Doc<"events">, op: "patch" | "rsvp" | "delete") {
  const failed = await ctx.db.query("outbound").withIndex("by_account_kind_status", q =>
    q.eq("account_id", account._id).eq("kind", "calendar").eq("status", "error")).collect();
  let remainingForEvent = false;
  let superseded = 0;
  for (const row of failed) {
    if (row.payload.event_id !== event._id) continue;
    if (row.payload.op === "insert" && op !== "delete") {
      remainingForEvent = true;
      continue;
    }
    await ctx.db.patch(row._id, { status: "done", error: `Superseded by a later ${op}: ${row.error ?? "failed"}`.slice(0, 1000), updated_at: Date.now() });
    superseded++;
  }
  if (!remainingForEvent && event.write_error) await ctx.db.patch(event._id, { write_error: undefined, updated_at: Date.now() });
  if (!superseded) return;
  const latest = await ctx.db.query("outbound").withIndex("by_account_kind_status", q =>
    q.eq("account_id", account._id).eq("kind", "calendar").eq("status", "error")).order("desc").first();
  await ctx.db.patch(account._id, { calendar_write_error: latest?.error ?? undefined, updated_at: Date.now() });
}

export async function createEvent(ctx: Ctx, { account }: { account: Doc<"accounts"> }, args: any) {
  const calendar = await calendarFor(ctx, account, args?.calendar_google_id);
  if (!writable(calendar)) throw new Error("Calendar is read-only");
  const clientId = boundedText(args?.client_id, "client_id", 200, true);
  const input = validateEvent(args);
  const lines = args?.recurrence === undefined ? [] : Array.isArray(args.recurrence) ? args.recurrence : [args.recurrence];
  if (lines.length > 1 || lines.some((l: unknown) => typeof l !== "string")) throw new Error("Give one repeat rule");
  const rule = lines.length ? parseRule(lines[0], input.all_day) : undefined;
  const series = rule && {
    recurrence: [ruleLine(rule, input.all_day)],
    ...(input.all_day ? {} : { time_zone: validTimeZone(args.time_zone) }),
  };
  const now = Date.now();
  const occurrences = rule ? expandSeries({ ...input, ...series }, rule, now - WINDOW_PAST_MS, now + WINDOW_FUTURE_MS) : [];
  const fingerprint = await hashToken(JSON.stringify({ ...input, ...series, description: input.description ?? "", location: input.location ?? "", attendees: [...(input.attendees ?? [])].sort() }));
  const existing = await ctx.db.query("events").withIndex("by_account_client", q =>
    q.eq("account_id", account._id).eq("client_id", clientId)).unique();
  if (existing) {
    if (existing.calendar_google_id !== calendar.google_id) throw new Error("client_id already belongs to another calendar");
    if (existing.create_fingerprint !== fingerprint) throw new Error("This draft was already created with different or unverified details. Open the existing event to apply your changes, or start a new draft to create a separate event.");
    return { event_id: existing._id, google_id: existing.google_id, client_id: clientId };
  }
  const googleId = await hashToken(`${account._id}:${calendar.google_id}:${clientId}`);
  const shared = {
    summary: input.summary, description: input.description, location: input.location, all_day: input.all_day,
    attendees: (input.attendees ?? []).map(email => ({ email, response_status: "needsAction" })),
    account_id: account._id, calendar_google_id: calendar.google_id,
    organizer: { email: calendar.google_id, self: true }, status: "confirmed" as const,
    conference_url: conferenceUrl({ id: googleId, location: input.location, description: input.description }),
  };
  const id = await ctx.db.insert("events", {
    ...shared, start: input.start, end: input.end, google_id: googleId,
    client_id: clientId, create_fingerprint: fingerprint, recurring: rule ? true : undefined,
    updated_at: now,
  });
  // Each occurrence under the id Google will give it, so sync updates these
  // rows in place; a full sync drops any Google does not return.
  for (const o of occurrences) {
    await ctx.db.insert("events", {
      ...shared, start: o.start, end: o.end, google_id: `${googleId}_${o.id_suffix}`,
      client_id: `${clientId}_${o.id_suffix}`, recurring_event_id: googleId,
      series: { recurrence: series!.recurrence, start: input.start, end: input.end, all_day: input.all_day, ...("time_zone" in series! ? { time_zone: series!.time_zone } : {}) },
      local_written_at: now, updated_at: now,
    });
  }
  await queue(ctx, account, (await ctx.db.get(id))!, { op: "insert", client_id: clientId, input: { ...input, ...series } });
  return { event_id: id, google_id: googleId, client_id: clientId };
}

/** Which part of a repeating event a write covers. Absent or "one" is the
 *  occurrence named; `series: true` is the older spelling of "all". */
function seriesScope(args: any): "following" | "all" | undefined {
  if (args?.series === true) return "all";
  const scope = args?.scope;
  if (scope === undefined || scope === "one") return undefined;
  if (scope !== "following" && scope !== "all") throw new Error("scope must be one, following or all");
  return scope;
}

async function target(ctx: Ctx, account: Doc<"accounts">, args: any) {
  const calendar = await calendarFor(ctx, account, args?.calendar_google_id);
  if (typeof args?.google_id !== "string") throw new Error("google_id is required");
  const event = await eventFor(ctx, account._id, calendar.google_id, args.google_id);
  if (!event) throw new Error("No such event");
  return { calendar, event };
}

export async function updateEvent(ctx: Ctx, { account }: { account: Doc<"accounts"> }, args: any) {
  const { calendar, event } = await target(ctx, account, args);
  const scope = seriesScope(args);
  if ((scope || args?.patch?.recurrence) && await alreadyWritten(ctx, account, args.client_id)) return { event_id: event._id, updated: true };
  if (scope) return await updateSeries(ctx, account, calendar, event, args, scope);
  if (!canEdit(event, calendar)) throw new Error("Only the organizer can edit an event in a writable calendar");
  if (event.deleted) throw new Error("Event was deleted");
  const patch = args.patch ?? args;
  const fields = ["summary", "description", "location", "start", "end", "all_day", "attendees"] as const;
  const changes = Object.fromEntries(fields.filter(k => patch[k] !== undefined).map(k => [k, patch[k]]));
  const input = validateEvent({ ...event, attendees: [], ...changes });
  await supersedeFailedWrites(ctx, account, event, "patch");
  const outgoing = Object.fromEntries(Object.keys(changes).map(k => [k, input[k as keyof EventWrite]]));
  if (["start", "end", "all_day"].some(k => k in changes)) Object.assign(outgoing, { start: input.start, end: input.end, all_day: input.all_day });
  await ctx.db.patch(event._id, {
    ...input,
    attendees: "attendees" in changes ? input.attendees!.map(email => event.attendees.find(a => a.email.toLowerCase() === email) ?? { email, response_status: "needsAction" }) : event.attendees,
    conference_url: conferenceUrl({ id: event.google_id, hangoutLink: event.native_conference_url, location: input.location, description: input.description }),
  });
  if (Array.isArray(patch.recurrence) && !event.recurring_event_id) {
    // A one-off event starts repeating: it becomes the series' first
    // occurrence (shared lib/seriesPlan planMakeSeries).
    const clientId = boundedText(args?.client_id, "client_id", 200, true);
    if (patch.recurrence.length !== 1 || typeof patch.recurrence[0] !== "string") throw new Error("Give one repeat rule");
    const lines = [ruleLine(parseRule(patch.recurrence[0], input.all_day), input.all_day)];
    const zone = input.all_day ? undefined : validTimeZone(args.time_zone);
    const now = Date.now();
    const made = planMakeSeries({ ...event, ...input, attendees: event.attendees }, lines, { clientId, zone: zone ?? "UTC", window: [now - WINDOW_PAST_MS, now + WINDOW_FUTURE_MS] });
    for (const row of made.inserts) {
      const existing = await eventFor(ctx, account._id, calendar.google_id, row.google_id);
      if (existing) continue;
      await ctx.db.insert("events", {
        ...row, account_id: account._id, calendar_google_id: calendar.google_id, organizer: event.organizer, status: "confirmed",
        conference_url: conferenceUrl({ id: row.google_id, location: row.location, description: row.description }),
        local_written_at: now, updated_at: now,
      });
    }
    await ctx.db.patch(event._id, { recurring: true });
    Object.assign(outgoing, { start: input.start, end: input.end, all_day: input.all_day, recurrence: lines, ...(zone ? { time_zone: zone } : {}) });
  }
  await queue(ctx, account, event, { op: "patch", google_id: event.google_id, patch: outgoing });
  return { event_id: event._id, updated: true };
}

/** Every row of one series in a calendar: its occurrences share the
 *  series id as a prefix (`<series id>_<start>`). */
async function seriesRows(ctx: ReadCtx, account: Doc<"accounts">, calendar: Doc<"calendars">, seriesId: string) {
  return await ctx.db.query("events").withIndex("by_account_google", q =>
    q.eq("account_id", account._id).eq("calendar_google_id", calendar.google_id).gt("google_id", `${seriesId}_`).lt("google_id", `${seriesId}_\uffff`)).collect();
}

/** The row a write to a whole series is queued on. Sync never stores a
 *  series itself (it reads occurrences), so one made in Google gets a
 *  stand-in copied from the occurrence, which readers never see. */
async function seriesMaster(ctx: Ctx, account: Doc<"accounts">, calendar: Doc<"calendars">, event: Doc<"events">, seriesId: string) {
  const found = await eventFor(ctx, account._id, calendar.google_id, seriesId);
  if (found) return found;
  const { _id, _creationTime, recurring_event_id, client_id, create_fingerprint, pending_outbound, write_error, series, ...rest } = event;
  const times = series ? { start: series.start, end: series.end, all_day: series.all_day } : {};
  return (await ctx.db.get(await ctx.db.insert("events", { ...rest, ...times, google_id: seriesId, recurring: true, updated_at: Date.now() })))!;
}

function seriesIdOf(event: Doc<"events">) {
  const seriesId = event.recurring ? event.google_id : event.recurring_event_id;
  if (!seriesId) throw new Error("This event does not repeat");
  return seriesId;
}

async function deleteSeries(ctx: Ctx, account: Doc<"accounts">, calendar: Doc<"calendars">, event: Doc<"events">) {
  const seriesId = event.recurring ? event.google_id : event.recurring_event_id;
  if (!seriesId) throw new Error("This event does not repeat; delete it without series");
  const master = await seriesMaster(ctx, account, calendar, event, seriesId);
  if (!canEdit(master, calendar, true)) throw new Error("Only the organizer can delete a series in a writable calendar");
  const live = (await seriesRows(ctx, account, calendar, seriesId)).filter(row => !row.deleted);
  if (master.deleted && !live.length) return { deleted: true, occurrences: 0 };
  for (const row of live) await ctx.db.patch(row._id, { deleted: true, updated_at: Date.now() });
  await supersedeFailedWrites(ctx, account, master, "delete");
  await ctx.db.patch(master._id, { deleted: true });
  await queue(ctx, account, master, { op: "delete", google_id: seriesId, series: true });
  return { deleted: true, occurrences: live.length };
}

// "This and following": the occurrences from this one on go, and the series
// ends just before it. From the first occurrence it is the whole series.
async function deleteFollowing(ctx: Ctx, account: Doc<"accounts">, calendar: Doc<"calendars">, event: Doc<"events">) {
  if (!event.recurring_event_id) throw new Error("This event does not repeat");
  if (!canEdit(event, calendar)) throw new Error("Only the organizer can delete events in a writable calendar");
  const rows = await seriesRows(ctx, account, calendar, event.recurring_event_id);
  const plan = planSeriesDelete(event, rows, "following");
  if (plan.scope === "all") return await deleteSeries(ctx, account, calendar, event);
  const now = Date.now();
  for (const row of plan.deletes) if (!row.deleted) await ctx.db.patch(row._id, { deleted: true, local_written_at: now, updated_at: now });
  for (const { row, set } of plan.patches) await ctx.db.patch(row._id, { ...set, updated_at: now });
  const master = await seriesMaster(ctx, account, calendar, event, plan.seriesId);
  await supersedeFailedWrites(ctx, account, master, "patch");
  await queue(ctx, account, master, { op: "series_truncate", google_id: plan.seriesId, from: plan.from });
  return { deleted: true, occurrences: plan.deletes.length };
}

/** The series fields of an edit, checked the way a single edit is. */
function seriesEdit(event: Doc<"events">, patch: Record<string, unknown>): SeriesEdit {
  const fields = ["summary", "description", "location", "start", "end", "all_day", "attendees"] as const;
  const changes = Object.fromEntries(fields.filter(k => patch[k] !== undefined).map(k => [k, patch[k]]));
  const input = validateEvent({ ...event, attendees: [], ...changes });
  const edit: SeriesEdit = Object.fromEntries(Object.keys(changes).map(k => [k, input[k as keyof EventWrite]]));
  if (patch.recurrence === null) edit.recurrence = null;
  else if (patch.recurrence !== undefined) {
    const lines = Array.isArray(patch.recurrence) ? patch.recurrence : [patch.recurrence];
    if (lines.length !== 1 || typeof lines[0] !== "string") throw new Error("Give one repeat rule");
    edit.recurrence = [ruleLine(parseRule(lines[0], input.all_day), input.all_day)];
  }
  return edit;
}

// "This and following" or "all events". The plan (shared lib/seriesPlan)
// rewrites the occurrences on hand exactly as the app did; the queued write
// carries the change itself, and the outbound step works it out again from
// Google's copy of the series, then reads the series back.
/** Whether a series write under this client id already ran: an outbox
 *  retry resends it after the rows it made exist, and the occurrence it
 *  names may be gone since. */
async function alreadyWritten(ctx: ReadCtx, account: Doc<"accounts">, clientId: unknown) {
  if (typeof clientId !== "string" || !clientId) return false;
  return !!(await ctx.db.query("events").withIndex("by_account_client", q => q.eq("account_id", account._id).eq("client_id", clientId)).first() ??
    await ctx.db.query("events").withIndex("by_account_client", q =>
      q.eq("account_id", account._id).gt("client_id", `${clientId}_`).lt("client_id", `${clientId}_\uffff`)).first());
}

async function updateSeries(ctx: Ctx, account: Doc<"accounts">, calendar: Doc<"calendars">, event: Doc<"events">, args: any, scope: "following" | "all") {
  const clientId = boundedText(args?.client_id, "client_id", 200, true);
  if (!event.recurring_event_id) throw new Error("This event does not repeat");
  if (!canEdit(event, calendar)) throw new Error("Only the organizer can edit a series in a writable calendar");
  if (event.deleted) throw new Error("Event was deleted");
  const edit = seriesEdit(event, args.patch ?? {});
  const zone = args.time_zone === undefined ? "UTC" : validTimeZone(args.time_zone);
  const newSeriesId = await hashToken(`${account._id}:${calendar.google_id}:${clientId}`);
  const rows = await seriesRows(ctx, account, calendar, event.recurring_event_id);
  const now = Date.now();
  const plan = planSeriesEdit(event, rows, scope, edit, { clientId, newSeriesId, zone, window: [now - WINDOW_PAST_MS, now + WINDOW_FUTURE_MS] });
  if (plan.next && edit.recurrence !== undefined && edit.recurrence !== null) {
    // The first occurrence must be one the rule makes.
    expandSeries(plan.next, parseRule(plan.next.recurrence[0], plan.next.all_day), plan.next.start, plan.next.start + 1);
  }
  const link = (row: { google_id: string; native_conference_url?: string; location?: string; description?: string }) =>
    conferenceUrl({ id: row.google_id, hangoutLink: row.native_conference_url, location: row.location, description: row.description });
  for (const { row, set } of plan.patches) {
    const next = { ...row, ...set };
    await ctx.db.patch(row._id, { ...set, conference_url: link(next), local_written_at: now, updated_at: now });
  }
  for (const row of plan.deletes) await ctx.db.patch(row._id, { deleted: true, local_written_at: now, updated_at: now });
  const shared = {
    account_id: account._id, calendar_google_id: calendar.google_id,
    organizer: event.organizer ?? { email: calendar.google_id, self: true }, status: "confirmed" as const,
    local_written_at: now, updated_at: now,
  };
  for (const row of plan.inserts) await ctx.db.insert("events", { ...shared, ...row, conference_url: link(row) });
  const master = await seriesMaster(ctx, account, calendar, event, plan.seriesId);
  if (plan.single && plan.scope === "all") {
    await ctx.db.patch(master._id, { ...plan.single, recurring: undefined, deleted: undefined, conference_url: link({ ...master, ...plan.single }), local_written_at: now, updated_at: now });
  } else if (plan.single) {
    await ctx.db.insert("events", { ...shared, ...plan.single, conference_url: link(plan.single) });
  }
  await supersedeFailedWrites(ctx, account, master, "patch");
  const { recurrence, ...fields } = edit;
  await queue(ctx, account, master, {
    op: plan.scope === "all" ? "series_patch" : "series_split",
    google_id: plan.seriesId, from: plan.from, client_id: clientId, new_id: newSeriesId, zone,
    was: { start: event.start, end: event.end, all_day: event.all_day },
    fields, ...(recurrence !== undefined ? { recurrence } : {}),
  });
  return { event_id: event._id, updated: true, scope: plan.scope, occurrences: plan.patches.length + plan.inserts.length };
}

export async function deleteEvent(ctx: Ctx, { account }: { account: Doc<"accounts"> }, args: any) {
  const { calendar, event } = await target(ctx, account, args);
  const scope = seriesScope(args);
  if (scope === "all") return await deleteSeries(ctx, account, calendar, event);
  if (scope === "following") return await deleteFollowing(ctx, account, calendar, event);
  if (!canEdit(event, calendar)) throw new Error("Only the organizer can delete an event in a writable calendar");
  if (event.deleted) return { deleted: true };
  await supersedeFailedWrites(ctx, account, event, "delete");
  await ctx.db.patch(event._id, { deleted: true });
  await queue(ctx, account, event, { op: "delete", google_id: event.google_id });
  return { deleted: true };
}

export async function rsvpEvent(ctx: Ctx, { account }: { account: Doc<"accounts"> }, args: any) {
  const { calendar, event } = await target(ctx, account, args);
  const response = args.response ?? args.my_response;
  if (!["accepted", "tentative", "declined"].includes(response)) throw new Error("Invalid RSVP response");
  if (!writable(calendar) || event.deleted || event.organizer?.self || !event.attendees.some(a => a.self && !a.organizer)) throw new Error("RSVP requires an invitation to you on a writable calendar");
  if (seriesScope(args) === "all") {
    const seriesId = seriesIdOf(event);
    const now = Date.now();
    for (const row of await seriesRows(ctx, account, calendar, seriesId)) {
      if (row.deleted || row.my_response === response) continue;
      await ctx.db.patch(row._id, { my_response: response, attendees: row.attendees.map(a => a.self ? { ...a, response_status: response } : a), local_written_at: now, updated_at: now });
    }
    const master = await seriesMaster(ctx, account, calendar, event, seriesId);
    await supersedeFailedWrites(ctx, account, master, "rsvp");
    await ctx.db.patch(master._id, { my_response: response, attendees: master.attendees.map(a => a.self ? { ...a, response_status: response } : a) });
    await queue(ctx, account, master, { op: "rsvp", google_id: seriesId, response, series: true });
    return { response };
  }
  if (event.my_response === response) return { response };
  await supersedeFailedWrites(ctx, account, event, "rsvp");
  await ctx.db.patch(event._id, {
    my_response: response,
    attendees: event.attendees.map(a => a.self ? { ...a, response_status: response } : a),
  });
  await queue(ctx, account, event, { op: "rsvp", google_id: event.google_id, response });
  return { response };
}

export async function retryCalendarWrites(ctx: Ctx, { account }: { account: Doc<"accounts"> }) {
  const rows = await ctx.db.query("outbound").withIndex("by_account_status", q =>
    q.eq("account_id", account._id).eq("status", "error")).collect();
  let retried = 0;
  for (const row of rows) {
    if (row.kind !== "calendar") continue;
    await ctx.db.patch(row._id, { status: "queued", attempts: 0, retry_at: undefined, error: undefined, updated_at: Date.now() });
    const event = row.payload.event_id ? await ctx.db.get(row.payload.event_id as Id<"events">) : null;
    if (event?.account_id === account._id) {
      await ctx.db.patch(event._id, { write_error: undefined, pending_outbound: event.pending_outbound ?? row._id, updated_at: Date.now() });
      await scheduleReconcile(ctx, (await ctx.db.get(event._id))!);
    }
    retried++;
  }
  await ctx.db.patch(account._id, { calendar_write_error: undefined, updated_at: Date.now() });
  await schedulePump(ctx, account);
  return { retried };
}

// The person gives up on their writes to one event that Google refused (a
// 4xx sends the same refused body every time). The failed rows close as done,
// so nothing waits behind them, and the event reads Google's copy again right
// away. A create Google never received has no copy there, so the event goes.
// Idempotent: a second call finds nothing failed and only re-reads Google.
export async function discardCalendarWrite(ctx: Ctx, { account }: { account: Doc<"accounts"> }, args: any) {
  const calendar = await calendarFor(ctx, account, args?.calendar_google_id);
  if (typeof args?.google_id !== "string") throw new Error("google_id is required");
  const event = await eventFor(ctx, account._id, calendar.google_id, args.google_id);
  if (!event) return { discarded: 0 };
  const failed = (await ctx.db.query("outbound").withIndex("by_account_kind_status", q =>
    q.eq("account_id", account._id).eq("kind", "calendar").eq("status", "error")).collect())
    .filter(row => row.payload.event_id === event._id);
  for (const row of failed) {
    await ctx.db.patch(row._id, { status: "done", error: `Discarded: ${row.error ?? "failed"}`.slice(0, 1000), updated_at: Date.now() });
  }
  const latest = await ctx.db.query("outbound").withIndex("by_account_kind_status", q =>
    q.eq("account_id", account._id).eq("kind", "calendar").eq("status", "error")).order("desc").first();
  await ctx.db.patch(account._id, { calendar_write_error: latest?.error ?? undefined, updated_at: Date.now() });
  const neverCreated = failed.some(row => row.payload.op === "insert");
  const dropped = new Set(failed.map(row => row._id));
  const after = Date.now() === event.reconcile_after ? Date.now() + 1 : Date.now();
  await ctx.db.patch(event._id, {
    write_error: undefined,
    pending_outbound: event.pending_outbound && dropped.has(event.pending_outbound) ? undefined : event.pending_outbound,
    ...(neverCreated ? { deleted: true } : {}),
    reconcile_after: neverCreated ? event.reconcile_after : after,
    local_written_at: Math.max(Date.now(), (event.local_written_at ?? 0) + 1), updated_at: Date.now(),
  });
  if (!neverCreated && account.provider !== "demo") {
    await ctx.scheduler.runAt(after, internal.calendar.sync.reconcileEvent, { eventId: event._id, after, failures: 0 });
  }
  return { discarded: failed.length };
}
