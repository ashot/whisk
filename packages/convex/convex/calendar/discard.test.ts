import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { convexTest } from "convex-test";
import schema from "../schema";
import { api, internal } from "../_generated/api";
import { Id } from "../_generated/dataModel";
import { createAuthSession } from "../lib/auth";
import { CALENDAR_SCOPES } from "../gmail/oauth";
import { sealTokens } from "../lib/credentials";

// "Discard my change" on an event whose write Google refused with a 4xx:
// the failed row closes, the event stops showing the error, later writes no
// longer wait, and the event reads Google's copy again.

process.env.WHISK_CREDENTIALS_KEY ??= Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64");

const modules = {
  "../_generated/api.js": () => import("../_generated/api.js"),
  "../_generated/server.js": () => import("../_generated/server.js"),
  "../auth.ts": () => import("../auth"),
  "../demo.ts": () => import("../demo"),
  "../dispatch.ts": () => import("../dispatch"),
  "../sync.ts": () => import("../sync"),
  "../gmail/sync.ts": () => import("../gmail/sync"),
  "../gmail/oauth.ts": () => import("../gmail/oauth"),
  "../gmail/pump.ts": () => import("../gmail/pump"),
  "../calendar/read.ts": () => import("./read"),
  "../calendar/demo.ts": () => import("./demo"),
  "../calendar/sync.ts": () => import("./sync"),
  "../calendar/outbound.ts": () => import("./outbound"),
};
type Harness = ReturnType<typeof convexTest>;
const originalFetch = globalThis.fetch;
let timers: ReturnType<typeof spyOn>;
beforeEach(() => { timers = spyOn(globalThis, "setTimeout").mockImplementation((() => 0) as any); });
afterEach(() => { globalThis.fetch = originalFetch; timers.mockRestore(); });

async function fixture() {
  const t = convexTest(schema, modules);
  const data = await t.run(async ctx => {
    const now = Date.now();
    const userId = await ctx.db.insert("users", { email: `${crypto.randomUUID()}@example.org` });
    const accountId = await ctx.db.insert("accounts", { email: "me@example.org", user_id: userId, provider: "gmail", scopes: [...CALENDAR_SCOPES], sync_status: "idle", updated_at: now });
    await ctx.db.insert("calendars", { account_id: accountId, google_id: "me@example.org", summary: "Work", selected: true, primary: true, access_role: "owner", updated_at: now });
    const token = await createAuthSession(ctx, userId);
    await ctx.db.insert("credentials", { account_id: accountId, ...(await sealTokens(accountId, { access_token: "test", refresh_token: "test" })), expiry: now + 3600000 });
    return { token, accountId };
  });
  return { t, ...data };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
const dispatch = (f: Fixture, action: string, args: Record<string, unknown> = {}) =>
  f.t.mutation(api.dispatch.dispatch, { token: f.token, action, args: { account_id: f.accountId, calendar_google_id: "me@example.org", ...args } });
const event = async (t: Harness, id: Id<"events">) => (await t.run(ctx => ctx.db.get(id)))!;
const claim = (f: Fixture) => f.t.mutation(internal.gmail.pump.claimNext, { accountId: f.accountId });
const START = Date.now() + 3600000;
const google = (id: string) => ({
  id, summary: "Design review", organizer: { email: "me@example.org", self: true },
  start: { dateTime: new Date(START).toISOString() }, end: { dateTime: new Date(START + 3600000).toISOString() },
});

async function delivered(f: Fixture) {
  const made = await dispatch(f, "createEvent", { client_id: crypto.randomUUID(), summary: "Design review", start: START, end: START + 3600000, all_day: false });
  const insert = (await claim(f))!;
  await f.t.mutation(internal.gmail.pump.finish, { outboundId: insert._id, status: "done", attempt: 1 });
  return made as { event_id: Id<"events">; google_id: string };
}

describe("discardCalendarWrite", () => {
  test("drops a refused all-day change and restores Google's version", async () => {
    const f = await fixture();
    const made = await delivered(f);
    const day = Math.floor(START / 86400000) * 86400000;
    await dispatch(f, "updateEvent", { google_id: made.google_id, patch: { all_day: true, start: day, end: day + 86400000 } });
    const patch = (await claim(f))!;
    await f.t.mutation(internal.gmail.pump.finish, { outboundId: patch._id, status: "error", attempt: 1, error: "Calendar PATCH /calendar/v3/calendars/x/events/y failed (400): Invalid start time." });
    expect(await event(f.t, made.event_id)).toMatchObject({ all_day: true, write_error: expect.stringContaining("Invalid start time") });

    expect(await dispatch(f, "discardCalendarWrite", { google_id: made.google_id })).toEqual({ discarded: 1 });
    const cleared = await event(f.t, made.event_id);
    expect(cleared.write_error).toBeUndefined();
    expect(cleared.pending_outbound).toBeUndefined();
    expect((await f.t.run(ctx => ctx.db.get(patch._id)))!.status).toBe("done");
    expect((await f.t.run(ctx => ctx.db.get(f.accountId)))!.calendar_write_error).toBeUndefined();

    // The catch-up runs now, not after the usual delay, and brings Google's copy.
    expect(cleared.reconcile_after).toBeLessThanOrEqual(Date.now());
    globalThis.fetch = (async () => Response.json(google(made.google_id))) as typeof fetch;
    await f.t.action(internal.calendar.sync.reconcileEvent, { eventId: made.event_id, after: cleared.reconcile_after! });
    expect(await event(f.t, made.event_id)).toMatchObject({ all_day: false, start: START, end: START + 3600000 });

    // A second discard (the outbox retrying it) changes nothing.
    expect(await dispatch(f, "discardCalendarWrite", { google_id: made.google_id })).toEqual({ discarded: 0 });
  });

  test("a later write no longer waits behind the discarded one", async () => {
    const f = await fixture();
    const made = await delivered(f);
    await dispatch(f, "updateEvent", { google_id: made.google_id, patch: { summary: "Refused" } });
    const patch = (await claim(f))!;
    await f.t.mutation(internal.gmail.pump.finish, { outboundId: patch._id, status: "error", attempt: 1, error: "Calendar PATCH failed (400): Bad Request" });
    await f.t.run(ctx => ctx.db.insert("outbound", {
      account_id: f.accountId, kind: "calendar", status: "queued", attempts: 0, created_at: Date.now(), updated_at: Date.now(),
      payload: { op: "patch", event_id: made.event_id, calendar_google_id: "me@example.org", google_id: made.google_id, patch: { summary: "Later" } },
    } as any));
    expect(await claim(f)).toBeNull();
    await dispatch(f, "discardCalendarWrite", { google_id: made.google_id });
    expect((await claim(f))?.payload.patch).toEqual({ summary: "Later" });
  });

  test("discarding a create Google never received removes the event", async () => {
    const f = await fixture();
    const made = await dispatch(f, "createEvent", { client_id: crypto.randomUUID(), summary: "Never made", start: START, end: START + 3600000, all_day: false }) as { event_id: Id<"events">; google_id: string };
    const insert = (await claim(f))!;
    await f.t.mutation(internal.gmail.pump.finish, { outboundId: insert._id, status: "error", attempt: 1, error: "Calendar POST failed (403): Forbidden" });
    expect(await dispatch(f, "discardCalendarWrite", { google_id: made.google_id })).toEqual({ discarded: 1 });
    const gone = await event(f.t, made.event_id);
    expect(gone.deleted).toBe(true);
    expect(gone.write_error).toBeUndefined();
  });
});
