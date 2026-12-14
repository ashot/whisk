import { v } from "convex/values";
import { httpAction, internalMutation } from "./_generated/server";
import { internal } from "./_generated/api";
import { Doc, Id } from "./_generated/dataModel";
import { createAuthSession, loginRowsForUser, secretMatches } from "./lib/auth";
import { UNION_BROKER, bearer } from "./lib/union";

// Union Mail sign-in (plan pl-1177). Union's backend, holding
// UNION_MAIL_WHISK_SECRET, asks for a Whisk session for one of its members;
// the member's Gmail grant stays with Union (lib/union.ts). The user is keyed
// by Union's member id and the mailbox is marked as brokered, so Whisk never
// runs OAuth, keeps a refresh token, or revokes the grant for it.

/** The device name every Union login carries (devices.list shows it). */
export const UNION_DEVICE_NAME = "Union";

/** Union logins kept per member. Every page load of Union's mail screen
 *  mints one; the oldest beyond this are pruned so the table does not grow
 *  with each visit, while the open tabs of one person keep working. */
const UNION_LOGINS_KEPT = 10;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

/**
 * POST /union/session. Body `{ unionUserId, email, name? }`, where `email` is
 * the Google address that holds the grant. Answers 200 `{ token }` (an
 * auth_sessions token), 401 `{ error: "unauthorized" }` for a missing or
 * wrong secret, 400 `{ error: "invalid_request" }`, or 409
 * `{ error: "email_taken" }` when the address already belongs to someone who
 * is not this Union member. The secret is checked before the body is read.
 */
export const session = httpAction(async (ctx, request) => {
  if (!(await secretMatches(process.env.UNION_MAIL_WHISK_SECRET, bearer(request)))) {
    return json(401, { error: "unauthorized" });
  }
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return json(400, { error: "invalid_request" });
  }
  const unionUserId = typeof body.unionUserId === "string" ? body.unionUserId.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const name = typeof body.name === "string" && body.name.trim() ? body.name.trim().slice(0, 200) : undefined;
  if (!unionUserId || !email.includes("@")) return json(400, { error: "invalid_request" });

  const result = await ctx.runMutation(internal.union.upsertSession, { unionUserId, email, name });
  if (!result.ok) return json(409, { error: result.error });
  return json(200, { token: result.token });
});

export const upsertSession = internalMutation({
  args: { unionUserId: v.string(), email: v.string(), name: v.optional(v.string()) },
  handler: async (
    ctx,
    { unionUserId, email, name },
  ): Promise<{ ok: true; token: string; accountId: Id<"accounts"> } | { ok: false; error: "email_taken" }> => {
    const now = Date.now();
    let user = await ctx.db
      .query("users")
      .withIndex("by_union_user_id", (q) => q.eq("union_user_id", unionUserId))
      .unique();
    const account = await ctx.db
      .query("accounts")
      .withIndex("by_email", (q) => q.eq("email", email))
      .unique();

    // The address is someone else's: a whisk.email mailbox, or another Union
    // member's. Never merged into this member.
    if (account && (account.broker !== UNION_BROKER || (account.user_id && account.user_id !== user?._id))) {
      return { ok: false, error: "email_taken" };
    }
    // A Convex Auth user signed in with this address also owns it.
    const emailOwner = await ctx.db
      .query("users")
      .withIndex("email", (q) => q.eq("email", email))
      .first();
    if (emailOwner && emailOwner._id !== user?._id) return { ok: false, error: "email_taken" };

    if (!user) {
      // No `email` field: that one drives Convex Auth's sign-in dedup, and a
      // Union member signs in through Union, never through Whisk's Google.
      const userId = await ctx.db.insert("users", {
        union_user_id: unionUserId,
        name,
        primary_email: email,
        created_at: now,
        updated_at: now,
      });
      user = (await ctx.db.get(userId))!;
    } else if (name && name !== user.name) {
      await ctx.db.patch(user._id, { name, updated_at: now });
    }

    const accountId = await ensureBrokeredAccount(ctx, user, account, email, name);
    const token = await createAuthSession(ctx, user._id, { device_name: UNION_DEVICE_NAME });
    await pruneUnionLogins(ctx, user._id);
    return { ok: true, token, accountId };
  },
});

/**
 * The member's brokered mailbox for `email`, created on first sight. A new
 * mailbox, or one whose sync failed (Union refused a token until the member
 * reconnected Google there), starts a fresh backfill and Gmail watch: the
 * same start the OAuth callback gives a whisk.email mailbox.
 */
async function ensureBrokeredAccount(
  ctx: any,
  user: Doc<"users">,
  account: Doc<"accounts"> | null,
  email: string,
  name: string | undefined,
): Promise<Id<"accounts">> {
  const now = Date.now();
  let accountId: Id<"accounts">;
  if (!account) {
    accountId = await ctx.db.insert("accounts", {
      email,
      name,
      provider: "gmail" as const,
      broker: UNION_BROKER,
      sync_status: "backfilling" as const,
      user_id: user._id,
      updated_at: now,
    });
  } else if (account.sync_status === "error") {
    accountId = account._id;
    await ctx.db.patch(accountId, {
      sync_status: "backfilling" as const,
      sync_error: undefined,
      user_id: user._id,
      updated_at: now,
    });
  } else {
    if (!account.user_id) await ctx.db.patch(account._id, { user_id: user._id, updated_at: now });
    return account._id;
  }
  await ctx.scheduler.runAfter(0, internal.gmail.sync.backfill, { accountId });
  await ctx.scheduler.runAfter(0, internal.gmail.watch.watchAccount, { accountId });
  return accountId;
}

async function pruneUnionLogins(ctx: any, userId: Id<"users">): Promise<void> {
  const union = (await loginRowsForUser(ctx, userId, "device")).filter(
    (row) => row.device_name === UNION_DEVICE_NAME,
  );
  // Oldest first; keep the most recently used.
  union.sort((a, b) => a.last_seen_at - b.last_seen_at);
  for (const row of union.slice(0, Math.max(0, union.length - UNION_LOGINS_KEPT))) {
    await ctx.db.delete(row._id);
  }
}
