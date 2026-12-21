// What a change to "this and following" or "all events" of a repeating event
// does to the occurrence rows already on hand. The app's store and the
// server's write mutation both apply the same plan, so the optimistic
// timeline is the one the server writes; Google's own answer replaces both
// once the change reaches it (calendar/outbound.ts reads the series back).

import {
  type SeriesInfo,
  type Times,
  dayShift,
  expandSeries,
  fitUntil,
  occurrencesBefore,
  originalStart,
  parseRule,
  retime,
  rruleOf,
  seriesRule,
  shiftRuleDays,
  truncateRecurrence,
} from "./recurrence";

export type SeriesScope = "one" | "following" | "all";

/** The span of days the server mirrors from Google, around now. A series
 *  is expanded over the same span, here and there. */
export const WINDOW_PAST_MS = 14 * 86_400_000;
export const WINDOW_FUTURE_MS = 62 * 86_400_000;

/** The fields of an event row a plan reads and writes. */
export type PlanRow = {
  google_id: string;
  client_id?: string;
  recurring_event_id?: string;
  start: number;
  end: number;
  all_day: boolean;
  summary: string;
  description?: string;
  location?: string;
  attendees: Array<{ email: string; response_status?: string }>;
  series?: SeriesInfo;
  deleted?: boolean;
};

/** A change to a series, as the editor sends it: the fields the person
 *  changed on the occurrence they opened, and the repeat rule when they
 *  changed it (null when it no longer repeats). */
export type SeriesEdit = {
  summary?: string;
  description?: string;
  location?: string;
  attendees?: string[];
  start?: number;
  end?: number;
  all_day?: boolean;
  recurrence?: string[] | null;
};

export type SeriesPlan<T extends PlanRow> = {
  scope: "following" | "all";
  seriesId: string;
  /** Where the opened occurrence was first scheduled; a split starts there. */
  from: number;
  patches: Array<{ row: T; set: Partial<PlanRow> }>;
  deletes: T[];
  inserts: PlanRow[];
  /** The event that replaces the series when it stops repeating. Its
   *  google_id is the series' own for "all", the new id for a split. */
  single?: PlanRow;
  /** The old series' recurrence after a split ends it at `from`. */
  truncated?: string[];
  /** The series after the change, when its rule is known: the edited series
   *  for "all", the new one for a split. */
  next?: SeriesInfo;
};


/** The id of a series an occurrence row belongs to. */
export function seriesIdOf(row: Pick<PlanRow, "recurring_event_id">): string | undefined {
  return row.recurring_event_id || undefined;
}

function guests(previous: PlanRow["attendees"], emails: string[]): PlanRow["attendees"] {
  const wanted = [...new Set(emails.map((email) => email.trim().toLowerCase()))];
  return wanted.map((email) => previous.find((guest) => guest.email.toLowerCase() === email) ?? { email, response_status: "needsAction" });
}

function textFields(edit: SeriesEdit): Partial<PlanRow> {
  const out: Partial<PlanRow> = {};
  if (edit.summary !== undefined) out.summary = edit.summary.trim();
  if (edit.description !== undefined) out.description = edit.description.trim();
  if (edit.location !== undefined) out.location = edit.location.trim();
  return out;
}

function ordinal(row: PlanRow, seriesId: string): number {
  return originalStart(row.google_id, seriesId) ?? row.start;
}

/** The series' scope as it really applies: "this and following" from the
 *  first occurrence is the whole series. */
export function effectiveScope(target: PlanRow, scope: "following" | "all"): "following" | "all" {
  const seriesId = seriesIdOf(target);
  if (scope === "all" || !seriesId || !target.series) return scope;
  return ordinal(target, seriesId) <= target.series.start ? "all" : scope;
}

/**
 * Plans an edit of "this and following" or "all events" from `target`.
 * `rows` are the series' rows on hand (any order, deleted ones ignored);
 * `newSeriesId` names the series a split creates and `clientId` the write,
 * which new rows carry as `<clientId>_<suffix>` so the app's optimistic row
 * and the server's are the same row. `zone` is the person's time zone, used
 * when the series does not name one. `window` bounds what is expanded.
 */
export function planSeriesEdit<T extends PlanRow>(
  target: T,
  rows: readonly T[],
  scope: "following" | "all",
  edit: SeriesEdit,
  opts: { clientId: string; newSeriesId: string; zone: string; window: [number, number] },
): SeriesPlan<T> {
  const seriesId = seriesIdOf(target);
  if (!seriesId) throw new Error("This event does not repeat");
  const info = target.series;
  scope = effectiveScope(target, scope);
  const from = ordinal(target, seriesId);
  const live = rows.filter((row) => !row.deleted && row.recurring_event_id === seriesId);
  const affected = scope === "all" ? live : live.filter((row) => ordinal(row, seriesId) >= from);
  const zone = info?.time_zone ?? opts.zone;

  const was: Times = { start: target.start, end: target.end, all_day: target.all_day };
  const to: Times = { start: edit.start ?? target.start, end: edit.end ?? target.end, all_day: edit.all_day ?? target.all_day };
  const timeChanged = to.start !== was.start || to.end !== was.end || to.all_day !== was.all_day;
  const days = timeChanged ? dayShift(was, to, zone) : 0;
  const text = textFields(edit);
  const roster = edit.attendees !== undefined ? guests(target.attendees, edit.attendees) : undefined;

  // The first occurrence of the series after the change.
  const length = info ? info.end - info.start : target.end - target.start;
  const slot: Times | undefined = scope === "all"
    ? info && { start: info.start, end: info.end, all_day: info.all_day }
    : { start: from, end: from + length, all_day: target.all_day };
  const first = slot && (timeChanged ? retime(slot, was, to, zone) : slot);

  // Its rule: the one the person chose, or the old one moved with the days.
  let lines: string[] | null | undefined = edit.recurrence;
  if (lines === undefined && info) {
    lines = days ? info.recurrence.map((line) => (/^RRULE:/i.test(line) ? shiftRuleDays(line, days) : line)) : info.recurrence;
    if (scope === "following") {
      const before = occurrencesBefore(info, from);
      const count = /COUNT=(\d+)/i.exec(rruleOf(lines) ?? "");
      if (count && before !== null) {
        const left = Math.max(1, Number(count[1]) - before);
        lines = lines.map((line) => line.replace(/COUNT=\d+/i, `COUNT=${left}`));
      } else if (count) lines = undefined;
    }
  }
  if (lines && first) lines = fitUntil(lines, first.all_day);
  const next: SeriesInfo | undefined = lines && first
    ? { recurrence: lines, ...first, ...(first.all_day ? {} : { time_zone: zone }) }
    : undefined;
  const truncated = scope === "following" && info ? truncateRecurrence(info.recurrence, from, info.all_day) : undefined;

  const plan: SeriesPlan<T> = { scope, seriesId, from, patches: [], deletes: [], inserts: [], truncated, next };
  const newId = scope === "all" ? seriesId : opts.newSeriesId;
  const base = {
    summary: text.summary ?? target.summary,
    description: text.description ?? target.description,
    location: text.location ?? target.location,
    attendees: roster ?? target.attendees,
  };

  // No longer repeats: the series becomes one event at its first time.
  if (lines === null) {
    plan.deletes.push(...affected);
    const at = first ?? (timeChanged ? to : was);
    plan.single = { ...base, google_id: newId, client_id: opts.clientId, ...at };
    return plan;
  }

  const keep = (row: T) => {
    if (scope === "following" && truncated) plan.patches.push({ row, set: { series: { ...info!, recurrence: truncated } } });
  };
  for (const row of live) if (!affected.includes(row)) keep(row);

  // A new time or rule this file can expand: the occurrences are written
  // afresh, under the ids Google will give them.
  const rule = next && seriesRule(next);
  if (rule && (timeChanged || edit.recurrence !== undefined || scope === "following")) {
    const byId = new Map(affected.map((row) => [row.google_id, row]));
    const reused = new Set<T>();
    for (const o of expandSeries(next!, rule, opts.window[0], opts.window[1])) {
      const googleId = `${newId}_${o.id_suffix}`;
      const existing = byId.get(googleId);
      const times = { start: o.start, end: o.end, all_day: next!.all_day };
      if (existing) {
        reused.add(existing);
        plan.patches.push({ row: existing, set: { ...text, ...(roster ? { attendees: guests(existing.attendees, edit.attendees!) } : {}), ...times, series: next } });
      } else {
        plan.inserts.push({
          ...base, ...times, google_id: googleId, client_id: `${opts.clientId}_${o.id_suffix}`,
          recurring_event_id: newId, series: next,
        });
      }
    }
    for (const row of affected) if (!reused.has(row)) plan.deletes.push(row);
    return plan;
  }

  // Otherwise each occurrence on hand changes in place; Google's read-back
  // brings any it adds or renames.
  for (const row of affected) {
    const set: Partial<PlanRow> = { ...text };
    if (roster) set.attendees = guests(row.attendees, edit.attendees!);
    if (timeChanged) Object.assign(set, retime(row, was, to, zone));
    if (next) set.series = next;
    plan.patches.push({ row, set });
  }
  return plan;
}

/** Deleting "this and following" or "all events" from `target`: the rows
 *  that go, and the rows that stay with their series' shortened rule. */
export function planSeriesDelete<T extends PlanRow>(target: T, rows: readonly T[], scope: "following" | "all") {
  const seriesId = seriesIdOf(target);
  if (!seriesId) throw new Error("This event does not repeat");
  scope = effectiveScope(target, scope);
  const from = ordinal(target, seriesId);
  const live = rows.filter((row) => !row.deleted && row.recurring_event_id === seriesId);
  const deletes = scope === "all" ? live : live.filter((row) => ordinal(row, seriesId) >= from);
  const truncated = scope === "following" && target.series ? truncateRecurrence(target.series.recurrence, from, target.series.all_day) : undefined;
  const patches = truncated
    ? live.filter((row) => !deletes.includes(row)).map((row) => ({ row, set: { series: { ...target.series!, recurrence: truncated } } as Partial<PlanRow> }))
    : [];
  return { scope, seriesId, from, deletes, patches, truncated };
}

/**
 * A one-off event given a repeat rule becomes the series' first occurrence,
 * as in Google: the event's own row turns into the series row (which no
 * reader shows) and each occurrence in the window gets a row under the id
 * Google will give it, carrying `<clientId>_<suffix>` like a new series.
 */
export function planMakeSeries(
  event: PlanRow,
  lines: string[],
  opts: { clientId: string; zone: string; window: [number, number]; seriesId?: string },
): { series: SeriesInfo; inserts: PlanRow[] } {
  const rule = parseRule(lines[0], event.all_day);
  const series: SeriesInfo = {
    recurrence: lines, start: event.start, end: event.end, all_day: event.all_day,
    ...(event.all_day ? {} : { time_zone: opts.zone }),
  };
  const seriesId = opts.seriesId ?? event.google_id;
  const inserts = expandSeries(series, rule, opts.window[0], opts.window[1]).map((o) => ({
    summary: event.summary, description: event.description, location: event.location,
    attendees: event.attendees.map((guest) => ({ ...guest })),
    start: o.start, end: o.end, all_day: event.all_day,
    google_id: `${seriesId}_${o.id_suffix}`, client_id: `${opts.clientId}_${o.id_suffix}`,
    recurring_event_id: seriesId, series,
  }));
  return { series, inserts };
}
