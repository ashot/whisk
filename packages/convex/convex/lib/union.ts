// Union Mail: Whisk's screens inside Union's signed-in app. Union's own
// Google sign-in client holds the member's Gmail grant (gmail.modify), so
// Whisk runs no OAuth for these accounts. Two server secrets, one per
// direction, each sent as a Bearer token:
//
//   UNION_MAIL_WHISK_SECRET  Union's backend proves itself to Whisk
//                            (POST /union/session, union.ts).
//   UNION_MAIL_UNION_SECRET  Whisk proves itself to Union when it asks for
//                            an access token (fetchUnionAccessToken below),
//                            at UNION_MAIL_UNION_URL.

export const UNION_BROKER = "union" as const;

/** What a brokered account needs to ask Union for a token. */
export type UnionBroker = { kind: typeof UNION_BROKER; union_user_id: string; email: string };

export type UnionToken = { accessToken: string; expiresAt: number; scopes: string[] };

export type UnionTokenResult =
  | { ok: true; token: UnionToken }
  | { ok: false; status: number; body: string };

/** The presented `Authorization: Bearer <secret>`, or "". */
export function bearer(request: Request): string {
  const header = request.headers.get("Authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : "";
}

/**
 * Ask Union for a fresh Gmail access token for one member's address. Union
 * refreshes on its side; it answers 404 no_account, 403 missing_scope or
 * 410 revoked when it has nothing to give.
 */
export async function fetchUnionAccessToken(broker: UnionBroker): Promise<UnionTokenResult> {
  const base = process.env.UNION_MAIL_UNION_URL;
  const secret = process.env.UNION_MAIL_UNION_SECRET;
  if (!base || !secret) {
    throw new Error("Union Mail is not configured: set UNION_MAIL_UNION_URL and UNION_MAIL_UNION_SECRET");
  }
  const response = await fetch(`${base.replace(/\/+$/, "")}/api/internal/union-mail/google-token`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` },
    body: JSON.stringify({ unionUserId: broker.union_user_id, email: broker.email }),
  });
  const body = await response.text();
  if (!response.ok) return { ok: false, status: response.status, body };
  const parsed = JSON.parse(body) as Partial<UnionToken>;
  if (typeof parsed.accessToken !== "string" || typeof parsed.expiresAt !== "number") {
    return { ok: false, status: 502, body: `malformed token response: ${body.slice(0, 200)}` };
  }
  return {
    ok: true,
    token: {
      accessToken: parsed.accessToken,
      expiresAt: parsed.expiresAt,
      scopes: Array.isArray(parsed.scopes) ? parsed.scopes.filter((s) => typeof s === "string") : [],
    },
  };
}

/**
 * Union's refusals that mean the member must reconnect Google in Union: the
 * grant was revoked (410), lacks gmail.modify (403), or Union holds no Google
 * account for them at all (404). Everything else, Union's 502 unavailable
 * (Google itself failed), any other 5xx and a network error included, is
 * transient: the sync records an ordinary error, the cron tries again, and
 * the next good token clears it.
 */
export function unionNeedsReconnect(status: number): boolean {
  return status === 403 || status === 404 || status === 410;
}
