import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { convexTest } from "convex-test";
import schema from "./schema";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { createAuthSession } from "./lib/auth";
import { SIGNATURE_HEADER, TIMESTAMP_HEADER, retryDelay, signAppEvent } from "./lib/appEvents";

// New mail told to a connected app (appEvents.ts): who gets an event, that a
// message is sent once, what the envelope holds (never the body), how it is
// signed, and that a private thread is never announced.

const modules = {
  "./_generated/api.js": () => import("./_generated/api.js"),
  "./_generated/server.js": () => import("./_generated/server.js"),
  "./appEvents.ts": () => import("./appEvents"),
  "./gmail/sync.ts": () => import("./gmail/sync"),
  "./push.ts": () => import("./push"),
  "./privacy.ts": () => import("./privacy"),
};

const SECRET = "codecast-test-secret";
const EVENTS = "https://codecast.test";
const ENV = ["WHISK_APP_SECRET_CODECAST", "CODECAST_EVENTS_URL", "ANTHROPIC_API_KEY"];
const saved: Record<string, string | undefined> = {};
const realFetch = globalThis.fetch;

beforeEach(() => {
  for (const key of ENV) saved[key] = process.env[key];
  process.env.WHISK_APP_SECRET_CODECAST = SECRET;
  process.env.CODECAST_EVENTS_URL = EVENTS;
  delete process.env.ANTHROPIC_API_KEY;
});

// Scheduled deliveries and retries are cancelled as soon as they are queued:
// each test drives `deliver` itself, and a job left queued would write into
// a closed harness after the test.
const active: ReturnType<typeof convexTest>[] = [];
async function cancelScheduled(t: ReturnType<typeof convexTest>) {
  await t.run(async (ctx) => {
    const jobs = await ctx.db.system.query("_scheduled_functions").collect();
    for (const job of jobs) if (job.state.kind === "pending") await ctx.scheduler.cancel(job._id);
  });
}

afterEach(async () => {
  for (const t of active.splice(0)) {
    await cancelScheduled(t);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await t.finishInProgressScheduledFunctions();
  }
  for (const key of ENV) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  globalThis.fetch = realFetch;
});

async function setup(opts: { app?: boolean; scopes?: string[] } = {}) {
  const t = convexTest(schema, modules);
  active.push(t);
  const ids = await t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", { email: "nora@driftwork.io" });
    const accountId = await ctx.db.insert("accounts", {
      email: "nora@driftwork.io",
      provider: "gmail" as const,
      sync_status: "idle" as const,
      history_id: "100",
      user_id: userId,
      updated_at: Date.now(),
    });
    if (opts.app !== false) {
      await createAuthSession(ctx, userId, { device_name: "Codecast", app_id: "codecast", scopes: opts.scopes ?? ["mail.read", "mail.send"] });
    }
    const connection = (await ctx.db.query("auth_sessions").collect()).find((r) => r.app_id === "codecast");
    return { userId, accountId, connectionId: connection?._id };
  });
  return { t, ...ids };
}

const incoming = (over: Record<string, unknown> = {}) => ({
  gmail_id: "m1",
  thread_gmail_id: "t1",
  from: { name: "Theo Brandt", email: "theo@driftwork.io" },
  to: [{ email: "nora@driftwork.io" }],
  cc: [],
  bcc: [],
  date: Date.now() - 1000,
  snippet: "Reproduced. The retry path rebuilds the request.",
  body_text: "SECRET BODY: the retry path rebuilds the request from the draft.",
  label_ids: ["INBOX", "UNREAD"],
  is_unread: true,
  attachments: [],
  subject: "Composer drops attachments on retry",
  ...over,
});

type T = Awaited<ReturnType<typeof setup>>["t"];
const deliveries = async (t: T) => (await cancelScheduled(t), t.run(async (ctx) => await ctx.db.query("app_event_deliveries").collect()));

function captureFetch(status = 200) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), init });
    return new Response("{}", { status });
  }) as typeof fetch;
  return calls;
}

describe("signing", () => {
  test("the signature is HMAC-SHA256 over timestamp.body under the app secret", async () => {
    const body = '{"type":"mail.received"}';
    const expected = createHmac("sha256", SECRET).update(`1700000000.${body}`).digest("hex");
    expect(await signAppEvent(SECRET, "1700000000", body)).toBe(`sha256=${expected}`);
  });

  test("retries back off and end", () => {
    expect(retryDelay(1)).toBe(30_000);
    expect(retryDelay(6)).toBe(6 * 60 * 60_000);
    expect(retryDelay(7)).toBeNull();
  });
});

describe("enqueue", () => {
  test("fresh incoming mail queues one event per connected app, once per message", async () => {
    const { t, accountId, connectionId } = await setup();
    await t.mutation(internal.gmail.sync.applySyncedMessages, { accountId, messages: [incoming()] });
    // A history replay hands the same message over again.
    await t.mutation(internal.gmail.sync.applySyncedMessages, { accountId, messages: [incoming()] });
    const rows = await deliveries(t);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ app_id: "codecast", connection_id: connectionId, message_gmail_id: "m1", thread_gmail_id: "t1", status: "pending" });
  });

  test("the person's own mail, spam, old mail and a mailbox still backfilling queue nothing", async () => {
    const { t, accountId } = await setup();
    await t.mutation(internal.gmail.sync.applySyncedMessages, {
      accountId,
      messages: [
        incoming({ gmail_id: "own", from: { email: "nora@driftwork.io" } }),
        incoming({ gmail_id: "spam", thread_gmail_id: "t2", label_ids: ["SPAM"] }),
        incoming({ gmail_id: "old", thread_gmail_id: "t3", date: Date.now() - 24 * 60 * 60_000 }),
      ],
    });
    await t.run(async (ctx) => ctx.db.patch(accountId, { sync_status: "backfilling" as const }));
    await t.mutation(internal.gmail.sync.applySyncedMessages, { accountId, messages: [incoming({ gmail_id: "m9", thread_gmail_id: "t9" })] });
    expect(await deliveries(t)).toHaveLength(0);
  });

  test("no event without a connected app, without mail.read, or without an events URL", async () => {
    for (const opts of [{ app: false }, { scopes: ["calendar.read"] }]) {
      const { t, accountId } = await setup(opts);
      await t.mutation(internal.gmail.sync.applySyncedMessages, { accountId, messages: [incoming()] });
      expect(await deliveries(t)).toHaveLength(0);
    }
    delete process.env.CODECAST_EVENTS_URL;
    const { t, accountId } = await setup();
    await t.mutation(internal.gmail.sync.applySyncedMessages, { accountId, messages: [incoming()] });
    expect(await deliveries(t)).toHaveLength(0);
  });
});

describe("deliver", () => {
  async function queued() {
    const ctx = await setup();
    await ctx.t.mutation(internal.gmail.sync.applySyncedMessages, { accountId: ctx.accountId, messages: [incoming()] });
    const [row] = await deliveries(ctx.t);
    return { ...ctx, deliveryId: row._id as Id<"app_event_deliveries"> };
  }

  test("posts the signed envelope without the body and marks it delivered", async () => {
    const { t, deliveryId, connectionId, userId } = await queued();
    const calls = captureFetch(200);
    await t.action(internal.appEvents.deliver, { deliveryId });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${EVENTS}/whisk/events`);
    const body = String(calls[0].init.body);
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers[SIGNATURE_HEADER]).toBe(await signAppEvent(SECRET, headers[TIMESTAMP_HEADER], body));
    expect(JSON.parse(body)).toEqual({
      type: "mail.received",
      app_session: connectionId,
      whisk_user_id: userId,
      account_email: "nora@driftwork.io",
      thread_id: "t1",
      message_id: "m1",
      from: { email: "theo@driftwork.io", name: "Theo Brandt" },
      subject: "Composer drops attachments on retry",
      received_at: expect.any(Number),
    });
    expect(body).not.toContain("SECRET BODY");
    expect(body).not.toContain("Reproduced");
    expect((await deliveries(t))[0]).toMatchObject({ status: "delivered", attempts: 1 });

    // Delivered once: a second run sends nothing.
    await t.action(internal.appEvents.deliver, { deliveryId });
    expect(calls).toHaveLength(1);
  });

  test("a server error retries later; a refusal fails for good", async () => {
    const a = await queued();
    captureFetch(503);
    await a.t.action(internal.appEvents.deliver, { deliveryId: a.deliveryId });
    expect((await deliveries(a.t))[0]).toMatchObject({ status: "pending", attempts: 1, last_error: "HTTP 503" });

    const b = await queued();
    captureFetch(401);
    await b.t.action(internal.appEvents.deliver, { deliveryId: b.deliveryId });
    expect((await deliveries(b.t))[0]).toMatchObject({ status: "failed", attempts: 1 });
  });

  test("the last attempt's failure gives the event up", async () => {
    const { t, deliveryId } = await queued();
    await t.run(async (ctx) => ctx.db.patch(deliveryId, { attempts: 6 }));
    captureFetch(500);
    await t.action(internal.appEvents.deliver, { deliveryId });
    expect((await deliveries(t))[0]).toMatchObject({ status: "failed", attempts: 7 });
  });

  test("a private thread is never announced, and a disconnected app hears nothing", async () => {
    const a = await queued();
    await a.t.run(async (ctx) => {
      const thread = (await ctx.db.query("threads").collect())[0];
      await ctx.db.patch(thread._id, { private_mark: true });
    });
    const calls = captureFetch(200);
    await a.t.action(internal.appEvents.deliver, { deliveryId: a.deliveryId });
    expect((await deliveries(a.t))[0]).toMatchObject({ status: "dropped", last_error: "private" });

    const b = await queued();
    await b.t.run(async (ctx) => ctx.db.delete(b.connectionId!));
    await b.t.action(internal.appEvents.deliver, { deliveryId: b.deliveryId });
    expect((await deliveries(b.t))[0]).toMatchObject({ status: "dropped", last_error: "disconnected" });
    expect(calls).toHaveLength(0);
  });

  test("a thread whose privacy is still being read waits, and is dropped if never read", async () => {
    const { t, deliveryId, userId } = await queued();
    await t.run(async (ctx) => {
      await ctx.db.insert("client_state", { user_id: userId, prefs: { privacy_rules: [{ id: "r1", text: "medical mail", revision: 1 }] }, updated_at: Date.now() });
    });
    const calls = captureFetch(200);
    await t.action(internal.appEvents.deliver, { deliveryId });
    expect((await deliveries(t))[0]).toMatchObject({ status: "pending", attempts: 0 });
    await t.run(async (ctx) => ctx.db.patch(deliveryId, { created_at: Date.now() - 11 * 60_000 }));
    await t.action(internal.appEvents.deliver, { deliveryId });
    expect((await deliveries(t))[0]).toMatchObject({ status: "dropped" });
    expect(calls).toHaveLength(0);
  });
});
