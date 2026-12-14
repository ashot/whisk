import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import { Id } from "./_generated/dataModel";
import { GmailApiError, getAccessToken } from "./gmail/api";
import { sealCredential } from "./lib/credentials";
import { accountHealth } from "@mail/shared/src/lib/accountHealth";

// Union Mail (plan pl-1177): Union's backend asks for a member's Whisk
// session with its secret, and a brokered mailbox takes its Gmail access
// tokens from Union instead of a Whisk-held refresh token. These tests pin
// the secret gate, the one-user-one-mailbox upsert, the refusal to merge an
// address someone else owns, and the token path for brokered and ordinary
// mailboxes.

const modules = {
  "./_generated/api.js": () => import("./_generated/api.js"),
  "./_generated/server.js": () => import("./_generated/server.js"),
  "./http.ts": () => import("./http"),
  "./auth.ts": () => import("./auth"),
  "./union.ts": () => import("./union"),
  "./connect.ts": () => import("./connect"),
  "./devices.ts": () => import("./devices"),
  "./dispatch.ts": () => import("./dispatch"),
  "./sync.ts": () => import("./sync"),
  "./accounts.ts": () => import("./accounts"),
  "./migrations.ts": () => import("./migrations"),
  "./gmail/oauth.ts": () => import("./gmail/oauth"),
  "./gmail/sync.ts": () => import("./gmail/sync"),
  "./gmail/watch.ts": () => import("./gmail/watch"),
};

const WHISK_SECRET = "union-proves-itself";
const UNION_SECRET = "whisk-proves-itself";
const UNION_URL = "https://union.test";
const KEY = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64");
const ENV = [
  "UNION_MAIL_WHISK_SECRET",
  "UNION_MAIL_UNION_SECRET",
  "UNION_MAIL_UNION_URL",
  "WHISK_CREDENTIALS_KEY",
  "GMAIL_CLIENT_ID",
  "GMAIL_CLIENT_SECRET",
  "OAUTH_REDIRECT_URL",
];
const saved: Record<string, string | undefined> = {};
const realFetch = globalThis.fetch;

type Call = { url: string; init?: RequestInit };
let calls: Call[] = [];
/** Answers every outbound request; tests swap it per case. */
let answer: (call: Call) => Response = () => new Response("not stubbed", { status: 500 });

beforeEach(() => {
  for (const key of ENV) saved[key] = process.env[key];
  process.env.UNION_MAIL_WHISK_SECRET = WHISK_SECRET;
  process.env.UNION_MAIL_UNION_SECRET = UNION_SECRET;
  process.env.UNION_MAIL_UNION_URL = `${UNION_URL}/`;
  process.env.WHISK_CREDENTIALS_KEY = KEY;
  process.env.GMAIL_CLIENT_ID = "client";
  process.env.GMAIL_CLIENT_SECRET = "client-secret";
  process.env.OAUTH_REDIRECT_URL = "https://whisk.test/cb";
  calls = [];
  // Union refuses by default, so the backfill a new session schedules stops
  // at its first token request instead of reaching Gmail.
  answer = () => new Response(JSON.stringify({ error: "revoked" }), { status: 410 });
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const call = { url: String(url), init };
    calls.push(call);
    return answer(call);
  }) as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  for (const key of ENV) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

type T = ReturnType<typeof convexTest>;

/** Run every scheduled job to the end, so none lands in the next test. */
async function settleScheduled(t: T): Promise<void> {
  for (let i = 0; i < 100; i++) {
    await new Promise((r) => setTimeout(r, 5));
    const open = (await t.run(async (ctx) => ctx.db.system.query("_scheduled_functions").collect())).filter(
      (j) => j.state.kind === "pending" || j.state.kind === "inProgress",
    );
    if (open.length === 0) return;
    await t.finishInProgressScheduledFunctions();
  }
  throw new Error("scheduled jobs never settled");
}

function askSession(t: T, body: unknown, secret: string | null = WHISK_SECRET) {
  return t.fetch("/union/session", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(secret === null ? {} : { Authorization: `Bearer ${secret}` }),
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const actionCtx = (t: T) => ({
  runQuery: (fn: any, args: any) => t.query(fn, args),
  runMutation: (fn: any, args: any) => t.mutation(fn, args),
});

describe("POST /union/session", () => {
  test("a missing or wrong secret is refused before anything is written", async () => {
    const t = convexTest(schema, modules);
    const member = { unionUserId: "u-1", email: "pat@example.com" };
    expect((await askSession(t, member, null)).status).toBe(401);
    expect((await askSession(t, member, "wrong")).status).toBe(401);
    delete process.env.UNION_MAIL_WHISK_SECRET;
    expect((await askSession(t, member, WHISK_SECRET)).status).toBe(401);
    const users = await t.run(async (ctx) => ctx.db.query("users").collect());
    expect(users).toHaveLength(0);
  });

  test("a malformed body is a 400", async () => {
    const t = convexTest(schema, modules);
    expect((await askSession(t, "not json")).status).toBe(400);
    expect((await askSession(t, { unionUserId: "u-1" })).status).toBe(400);
    expect((await askSession(t, { email: "pat@example.com" })).status).toBe(400);
  });

  test("creates the member's user and brokered mailbox, then reuses them", async () => {
    const t = convexTest(schema, modules);
    const first = await askSession(t, { unionUserId: "u-1", email: "Pat@Example.com", name: "Pat" });
    expect(first.status).toBe(200);
    const { token } = (await first.json()) as { token: string };
    expect(token).toBeTruthy();

    const second = await askSession(t, { unionUserId: "u-1", email: "pat@example.com" });
    expect(second.status).toBe(200);
    const { token: again } = (await second.json()) as { token: string };
    expect(again).not.toBe(token);

    const { users, accounts, logins } = await t.run(async (ctx) => ({
      users: await ctx.db.query("users").collect(),
      accounts: await ctx.db.query("accounts").collect(),
      logins: await ctx.db.query("auth_sessions").collect(),
    }));
    expect(users).toHaveLength(1);
    expect(users[0]).toMatchObject({ union_user_id: "u-1", name: "Pat", primary_email: "pat@example.com" });
    // Not stamped: Convex Auth's sign-in dedup must never land on this user.
    expect(users[0].email).toBeUndefined();
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({
      email: "pat@example.com",
      provider: "gmail",
      broker: "union",
      user_id: users[0]._id,
    });
    expect(logins.map((l) => l.device_name)).toEqual(["Union", "Union"]);

    // Both tokens open the same mailbox through the ordinary session path.
    for (const t0 of [token, again]) {
      const { accounts: seen } = await t.query(api.sync.getAccount, { token: t0 });
      expect(seen.map((a: { email: string }) => a.email)).toEqual(["pat@example.com"]);
    }

    // The first call started the mailbox's backfill and watch.
    const jobs = await t.run(async (ctx) => ctx.db.system.query("_scheduled_functions").collect());
    expect(jobs.some((j) => j.name.includes("backfill"))).toBe(true);
    expect(jobs.some((j) => j.name.includes("watchAccount"))).toBe(true);
    await settleScheduled(t);
  });

  test("a mailbox Union will not serve shows as needing reconnect, and the next session restarts it", async () => {
    const t = convexTest(schema, modules);
    await askSession(t, { unionUserId: "u-1", email: "pat@example.com" });
    await settleScheduled(t);
    const failed = (await t.run(async (ctx) => ctx.db.query("accounts").unique()))!;
    expect(failed.sync_status).toBe("error");
    expect(accountHealth(failed as any).kind).toBe("reconnect");

    // The member reconnects Google in Union, whose page asks for a session.
    await askSession(t, { unionUserId: "u-1", email: "pat@example.com" });
    const restarted = (await t.run(async (ctx) => ctx.db.get(failed._id)))!;
    expect(restarted.sync_status).toBe("backfilling");
    expect(restarted.sync_error).toBeUndefined();
    await settleScheduled(t);
  });

  test("an address owned by a whisk.email user is not merged: 409", async () => {
    const t = convexTest(schema, modules);
    await t.run(async (ctx) => {
      const userId = await ctx.db.insert("users", { email: "pat@example.com", primary_email: "pat@example.com" });
      await ctx.db.insert("accounts", {
        email: "pat@example.com",
        provider: "gmail",
        sync_status: "idle",
        user_id: userId,
        updated_at: Date.now(),
      });
    });
    const res = await askSession(t, { unionUserId: "u-1", email: "pat@example.com" });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "email_taken" });
    const users = await t.run(async (ctx) => ctx.db.query("users").collect());
    expect(users).toHaveLength(1);
  });

  test("another Union member's address is a 409 too", async () => {
    const t = convexTest(schema, modules);
    expect((await askSession(t, { unionUserId: "u-1", email: "pat@example.com" })).status).toBe(200);
    const res = await askSession(t, { unionUserId: "u-2", email: "pat@example.com" });
    expect(res.status).toBe(409);
    await settleScheduled(t);
  });
});

/** A brokered mailbox as /union/session leaves it, without its jobs. */
async function brokeredAccount(t: T): Promise<Id<"accounts">> {
  return await t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", { union_user_id: "u-1", primary_email: "pat@example.com" });
    return await ctx.db.insert("accounts", {
      email: "pat@example.com",
      provider: "gmail",
      broker: "union",
      sync_status: "idle",
      user_id: userId,
      updated_at: Date.now(),
    });
  });
}

describe("getAccessToken", () => {
  test("a brokered mailbox asks Union once, then serves the cached token", async () => {
    const t = convexTest(schema, modules);
    const accountId = await brokeredAccount(t);
    const expiresAt = Date.now() + 3_600_000;
    answer = () =>
      new Response(
        JSON.stringify({ accessToken: "ya29.union", expiresAt, scopes: ["https://www.googleapis.com/auth/gmail.modify"] }),
      );

    // Two callers at once share one request.
    const [a, b] = await Promise.all([getAccessToken(actionCtx(t), accountId), getAccessToken(actionCtx(t), accountId)]);
    expect([a, b]).toEqual(["ya29.union", "ya29.union"]);
    expect(await getAccessToken(actionCtx(t), accountId)).toBe("ya29.union");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${UNION_URL}/api/internal/union-mail/google-token`);
    expect((calls[0].init?.headers as Record<string, string>).Authorization).toBe(`Bearer ${UNION_SECRET}`);
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ unionUserId: "u-1", email: "pat@example.com" });

    // Cached sealed, with no refresh token, and the granted scopes recorded.
    const { row, account } = await t.run(async (ctx) => ({
      row: await ctx.db.query("credentials").unique(),
      account: await ctx.db.get(accountId),
    }));
    expect(row?.access_token).not.toContain("ya29.union");
    expect(row?.refresh_token).toBeUndefined();
    expect(row?.expiry).toBe(expiresAt);
    expect(account?.scopes).toEqual(["https://www.googleapis.com/auth/gmail.modify"]);
  });

  test("a token within 60 s of expiry is fetched again", async () => {
    const t = convexTest(schema, modules);
    const accountId = await brokeredAccount(t);
    let n = 0;
    answer = () => new Response(JSON.stringify({ accessToken: `t-${++n}`, expiresAt: Date.now() + 30_000, scopes: [] }));
    expect(await getAccessToken(actionCtx(t), accountId)).toBe("t-1");
    expect(await getAccessToken(actionCtx(t), accountId)).toBe("t-2");
    expect(calls).toHaveLength(2);
  });

  test("Union's revoked and missing-scope answers read as needing reconnect", async () => {
    for (const [status, error] of [
      [410, "revoked"],
      [403, "missing_scope"],
    ] as const) {
      const t = convexTest(schema, modules);
      const accountId = await brokeredAccount(t);
      answer = () => new Response(JSON.stringify({ error }), { status });
      const caught = await getAccessToken(actionCtx(t), accountId).catch((e) => e);
      expect(caught).toBeInstanceOf(GmailApiError);
      expect(caught.status).toBe(status);
      // The sync error the apps show is the one a revoked Google grant leaves.
      const health = accountHealth({
        provider: "gmail",
        sync_status: "error",
        sync_error: `${caught.message} — ${caught.body}`,
      } as any);
      expect(health.kind).toBe("reconnect");
    }
  });

  test("Union unavailable, a 5xx or a network error is transient: no reconnect, nothing cached, next call retries", async () => {
    const failures: Array<() => Response> = [
      () => new Response(JSON.stringify({ error: "unavailable" }), { status: 502 }),
      () => new Response("upstream timeout", { status: 503 }),
      () => {
        throw new TypeError("fetch failed");
      },
    ];
    for (const fail of failures) {
      const t = convexTest(schema, modules);
      const accountId = await brokeredAccount(t);
      calls = [];
      answer = fail;
      const caught = await getAccessToken(actionCtx(t), accountId).catch((e) => e);
      expect(caught).toBeInstanceOf(Error);
      const health = accountHealth({
        provider: "gmail",
        sync_status: "error",
        sync_error: caught instanceof GmailApiError ? `${caught.message} — ${caught.body}` : caught.message,
      } as any);
      expect(health.kind).toBe("error");
      expect(await t.run(async (ctx) => ctx.db.query("credentials").collect())).toHaveLength(0);

      answer = () => new Response(JSON.stringify({ accessToken: "ya29.back", expiresAt: Date.now() + 3_600_000, scopes: [] }));
      expect(await getAccessToken(actionCtx(t), accountId)).toBe("ya29.back");
      expect(calls).toHaveLength(2);
    }
  });

  test("a sync that meets Union unavailable stays in the cron and recovers on the next pass", async () => {
    const t = convexTest(schema, modules);
    const accountId = await brokeredAccount(t);
    await t.run(async (ctx) => ctx.db.patch(accountId, { history_id: "100", send_as_at: Date.now() }));

    answer = () => new Response(JSON.stringify({ error: "unavailable" }), { status: 502 });
    await expect(t.action(internal.gmail.sync.incremental, { accountId })).rejects.toThrow();
    const failed = (await t.run(async (ctx) => ctx.db.get(accountId)))!;
    expect(failed.sync_status).toBe("error");
    expect(accountHealth(failed as any).kind).toBe("error");
    expect(await t.query(internal.gmail.oauth.accountsToSync, {})).toContain(accountId);

    answer = ({ url }) =>
      url.includes("union-mail/google-token")
        ? new Response(JSON.stringify({ accessToken: "ya29.back", expiresAt: Date.now() + 3_600_000, scopes: [] }))
        : new Response(JSON.stringify({ historyId: "101", history: [] }));
    await t.action(internal.gmail.sync.incremental, { accountId });
    const recovered = (await t.run(async (ctx) => ctx.db.get(accountId)))!;
    expect(recovered.sync_status).toBe("idle");
    expect(recovered.sync_error).toBeUndefined();
    expect(recovered.history_id).toBe("101");
    await settleScheduled(t);
  });

  test("a whisk.email mailbox keeps refreshing at Google, never Union", async () => {
    const t = convexTest(schema, modules);
    const { accountId } = await t.mutation(internal.gmail.oauth.completeConnect, {
      email: "sam@example.com",
      access_token: "ya29.google",
      refresh_token: "1//google-refresh",
      expiry: Date.now() + 3_600_000,
    });
    expect(await getAccessToken(actionCtx(t), accountId)).toBe("ya29.google");
    expect(calls).toHaveLength(0);

    await t.run(async (ctx) => {
      const row = await ctx.db.query("credentials").unique();
      await ctx.db.patch(row!._id, { expiry: Date.now() });
    });
    answer = () => new Response(JSON.stringify({ access_token: "ya29.fresh", expires_in: 3600 }));
    expect(await getAccessToken(actionCtx(t), accountId)).toBe("ya29.fresh");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://oauth2.googleapis.com/token");
    expect(String(calls[0].init?.body)).toContain("refresh_token=1%2F%2Fgoogle-refresh");
    await settleScheduled(t);
  });
});

describe("a brokered mailbox without a refresh token", () => {
  test("disconnects without a Google revoke, and the seal migration skips it", async () => {
    const t = convexTest(schema, modules);
    const res = await askSession(t, { unionUserId: "u-1", email: "pat@example.com" });
    const { token } = (await res.json()) as { token: string };
    await settleScheduled(t);
    const accountId = (await t.run(async (ctx) => ctx.db.query("accounts").unique()))!._id;
    await t.run(async (ctx) => {
      await ctx.db.insert("credentials", {
        account_id: accountId,
        access_token: await sealCredential("ya29.cached", accountId, "access_token"),
        expiry: Date.now() + 3_600_000,
      });
    });
    expect(await t.mutation(internal.migrations.sealCredentials, {})).toEqual({ sealed: 0, done: true });
    expect(await t.query(internal.migrations.unsealedCredentials, {})).toEqual({ total: 1, unsealed: 0 });

    await t.mutation(api.dispatch.dispatch, { token, action: "disconnectAccount", args: {} });
    const jobs = await t.run(async (ctx) => ctx.db.system.query("_scheduled_functions").collect());
    expect(jobs.some((j) => j.name.includes("revokeToken"))).toBe(false);
    const left = await t.run(async (ctx) => ctx.db.query("credentials").collect());
    expect(left).toHaveLength(0);
    await settleScheduled(t);
  });
});
