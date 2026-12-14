import { v } from "convex/values";
import { internalAction, internalMutation, internalQuery, type MutationCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { appEventsTarget, connectedApp, liveScopes } from "./lib/apps";
import { loginRowsForUser } from "./lib/auth";
import { privacyRulesForUser } from "./lib/privacy";
import { threadPrivacy } from "@mail/shared/src/lib/privacy";
import {
  DELIVERY_KEEP_MS,
  MAIL_EVENT_TYPE,
  PRIVACY_POLL_MS,
  PRIVACY_WAIT_MS,
  retryDelay,
  retryableStatus,
  signedEventHeaders,
  type MailEventEnvelope,
} from "./lib/appEvents";

// New mail, told to the apps a person connected (lib/appEvents.ts has the
// wire contract). The Gmail sync calls enqueueMailEvents for each fresh
// incoming message it inserts; each app login that takes events and holds
// mail.read gets one delivery row, and `deliver` sends it.
//
// What leaves is the envelope (sender, subject, ids), never the body, and
// only for a thread the app could read itself: an app login is kept from
// private mail, so a delivery waits for the thread's privacy read and drops
// the event if the thread turns out private or is never read.

export type NewMessage = { gmail_id: string; thread_gmail_id: string };

/**
 * Queue one event per app login that takes events, for each message. A row
 * already queued for the same login and message is left alone, which is the
 * dedupe a history replay or a re-sync relies on. Cheap when no app is
 * connected: one indexed read of the person's logins.
 */
export async function enqueueMailEvents(
  ctx: Pick<MutationCtx, "db" | "scheduler">,
  account: Doc<"accounts">,
  messages: NewMessage[],
): Promise<number> {
  if (messages.length === 0 || !account.user_id) return 0;
  const logins = (await loginRowsForUser(ctx, account.user_id, "app")).filter((row) => {
    const app = connectedApp(row.app_id);
    return !!app && !!appEventsTarget(app) && liveScopes(app.id, row.scopes).includes("mail.read");
  });
  if (logins.length === 0) return 0;
  const now = Date.now();
  let queued = 0;
  for (const login of logins) {
    for (const message of messages) {
      const existing = await ctx.db
        .query("app_event_deliveries")
        .withIndex("by_connection_message", (q) =>
          q.eq("connection_id", login._id).eq("account_id", account._id).eq("message_gmail_id", message.gmail_id),
        )
        .first();
      if (existing) continue;
      const id = await ctx.db.insert("app_event_deliveries", {
        app_id: login.app_id!,
        connection_id: login._id,
        user_id: account.user_id,
        account_id: account._id,
        message_gmail_id: message.gmail_id,
        thread_gmail_id: message.thread_gmail_id,
        status: "pending",
        attempts: 0,
        created_at: now,
      });
      await ctx.scheduler.runAfter(0, internal.appEvents.deliver, { deliveryId: id });
      queued++;
    }
  }
  return queued;
}

type Plan =
  | { kind: "done" }
  | { kind: "drop"; reason: string }
  | { kind: "wait" }
  | { kind: "send"; url: string; secret: string; envelope: MailEventEnvelope };

/** What a delivery should do now, read in one consistent snapshot. */
export const planDelivery = internalQuery({
  args: { deliveryId: v.id("app_event_deliveries") },
  handler: async (ctx, { deliveryId }): Promise<Plan> => {
    const row = await ctx.db.get(deliveryId);
    if (!row || row.status !== "pending") return { kind: "done" };
    const app = connectedApp(row.app_id);
    const target = app ? appEventsTarget(app) : null;
    if (!app || !target) return { kind: "drop", reason: "app takes no events" };
    const login = await ctx.db.get(row.connection_id);
    if (!login || login.app_id !== app.id || !liveScopes(app.id, login.scopes).includes("mail.read")) {
      return { kind: "drop", reason: "disconnected" };
    }
    const account = await ctx.db.get(row.account_id);
    if (!account || account.user_id !== row.user_id) return { kind: "drop", reason: "mailbox gone" };
    const message = await ctx.db
      .query("messages")
      .withIndex("by_account_gmail", (q) => q.eq("account_id", row.account_id).eq("gmail_id", row.message_gmail_id))
      .unique();
    if (!message || message.deleted) return { kind: "drop", reason: "message gone" };
    const thread = await ctx.db
      .query("threads")
      .withIndex("by_account_gmail", (q) => q.eq("account_id", row.account_id).eq("gmail_id", row.thread_gmail_id))
      .unique();
    if (!thread || thread.deleted) return { kind: "drop", reason: "thread gone" };
    const privacy = threadPrivacy(thread, await privacyRulesForUser(ctx, row.user_id));
    if (privacy === "private") return { kind: "drop", reason: "private" };
    if (privacy === "pending") return { kind: "wait" };
    return {
      kind: "send",
      ...target,
      envelope: {
        type: MAIL_EVENT_TYPE,
        app_session: row.connection_id,
        whisk_user_id: row.user_id,
        account_email: account.email,
        thread_id: row.thread_gmail_id,
        message_id: row.message_gmail_id,
        from: { email: message.from.email, ...(message.from.name ? { name: message.from.name } : {}) },
        subject: thread.subject || "",
        received_at: message.date,
        ...(thread.category ? { lane: thread.category } : {}),
      },
    };
  },
});

/** Record an attempt's outcome. Only a pending row moves, so a late answer
 *  from an attempt that raced another changes nothing. */
export const settle = internalMutation({
  args: {
    deliveryId: v.id("app_event_deliveries"),
    outcome: v.union(v.literal("delivered"), v.literal("failed"), v.literal("dropped"), v.literal("retry")),
    attempted: v.boolean(),
    error: v.optional(v.string()),
  },
  handler: async (ctx, { deliveryId, outcome, attempted, error }): Promise<{ retryInMs: number | null }> => {
    const row = await ctx.db.get(deliveryId);
    if (!row || row.status !== "pending") return { retryInMs: null };
    const attempts = row.attempts + (attempted ? 1 : 0);
    const now = Date.now();
    if (outcome === "retry") {
      const delay = retryDelay(attempts);
      if (delay !== null) {
        await ctx.db.patch(deliveryId, { attempts, last_error: error });
        await ctx.scheduler.runAfter(delay, internal.appEvents.deliver, { deliveryId });
        return { retryInMs: delay };
      }
      await ctx.db.patch(deliveryId, { attempts, status: "failed", settled_at: now, last_error: error });
      return { retryInMs: null };
    }
    await ctx.db.patch(deliveryId, { attempts, status: outcome, settled_at: now, ...(error ? { last_error: error } : {}) });
    return { retryInMs: null };
  },
});

/** Send one event, or wait for its thread's privacy read, or give it up. */
export const deliver = internalAction({
  args: { deliveryId: v.id("app_event_deliveries") },
  handler: async (ctx, { deliveryId }): Promise<void> => {
    const plan: Plan = await ctx.runQuery(internal.appEvents.planDelivery, { deliveryId });
    if (plan.kind === "done") return;
    if (plan.kind === "drop") {
      await ctx.runMutation(internal.appEvents.settle, { deliveryId, outcome: "dropped", attempted: false, error: plan.reason });
      return;
    }
    if (plan.kind === "wait") {
      const row: Doc<"app_event_deliveries"> | null = await ctx.runQuery(internal.appEvents.deliveryRow, { deliveryId });
      if (!row) return;
      if (Date.now() - row.created_at > PRIVACY_WAIT_MS) {
        await ctx.runMutation(internal.appEvents.settle, { deliveryId, outcome: "dropped", attempted: false, error: "privacy not read in time" });
      } else {
        await ctx.scheduler.runAfter(PRIVACY_POLL_MS, internal.appEvents.deliver, { deliveryId });
      }
      return;
    }
    const body = JSON.stringify(plan.envelope);
    let outcome: "delivered" | "failed" | "retry";
    let error: string | undefined;
    try {
      const response = await fetch(plan.url, {
        method: "POST",
        headers: await signedEventHeaders(plan.secret, body, Date.now()),
        body,
        signal: AbortSignal.timeout(15_000),
      });
      if (response.ok) outcome = "delivered";
      else {
        outcome = retryableStatus(response.status) ? "retry" : "failed";
        error = `HTTP ${response.status}`;
      }
    } catch (caught) {
      outcome = "retry";
      error = caught instanceof Error ? caught.message.slice(0, 200) : "network error";
    }
    await ctx.runMutation(internal.appEvents.settle, { deliveryId, outcome, attempted: true, error });
  },
});

export const deliveryRow = internalQuery({
  args: { deliveryId: v.id("app_event_deliveries") },
  handler: async (ctx, { deliveryId }): Promise<Doc<"app_event_deliveries"> | null> => await ctx.db.get(deliveryId),
});

/** Settled rows past their keep, cleared by the cron. */
export const pruneDeliveries = internalMutation({
  args: {},
  handler: async (ctx): Promise<{ pruned: number }> => {
    const stale = await ctx.db
      .query("app_event_deliveries")
      .withIndex("by_settled", (q) => q.gt("settled_at", 0).lt("settled_at", Date.now() - DELIVERY_KEEP_MS))
      .take(500);
    for (const row of stale) await ctx.db.delete(row._id);
    return { pruned: stale.length };
  },
});
