import { hmacSha256Hex } from "@platform/crypto/hmac_sha256";

// Events Whisk sends to a connected app's server: today one kind, new mail
// for a person who connected the app. The app learns that mail arrived and
// who it is from, never the body; it reads the thread with its app token
// like any other call, so Whisk's scope and private-mail rules still decide
// what it may see.
//
// The wire contract, which codecast's POST /whisk/events checks
// (codecast packages/convex/convex/lib/whiskEvents.ts):
//
//   POST <app events URL>
//   X-Whisk-Timestamp: <unix seconds>
//   X-Whisk-Signature: sha256=<hex HMAC-SHA256 of "<timestamp>.<body>" under the app secret>
//   body: MailEventEnvelope as JSON
//
// The secret is the one the app presents at the code exchange, so a
// deployment that can connect the app can also prove an event is Whisk's.
//
// This module is a leaf (no Convex imports), so tests and the delivery
// action share it.

export const MAIL_EVENT_TYPE = "mail.received";

export type MailEventEnvelope = {
  type: typeof MAIL_EVENT_TYPE;
  /** The app login (auth_sessions id) the event is for: the `connection_id`
   *  the app got from the code exchange. */
  app_session: string;
  /** The Whisk user the connection belongs to (the exchange's `user_id`). */
  whisk_user_id: string;
  /** The mailbox the message landed in. */
  account_email: string;
  /** Gmail's thread and message ids: `whisk read <thread_id>` opens it. */
  thread_id: string;
  message_id: string;
  from: { email: string; name?: string };
  subject: string;
  /** When the message was sent (its Date), epoch millis. */
  received_at: number;
  /** The Whisk lane the thread sits in when the event left, if placed yet. */
  lane?: string;
};

export const SIGNATURE_HEADER = "X-Whisk-Signature";
export const TIMESTAMP_HEADER = "X-Whisk-Timestamp";

/** The signature header's value for a body sent at `timestamp` (unix seconds). */
export async function signAppEvent(secret: string, timestamp: string, body: string): Promise<string> {
  return `sha256=${await hmacSha256Hex(secret, `${timestamp}.${body}`)}`;
}

/** The headers a signed event goes out with. */
export async function signedEventHeaders(secret: string, body: string, nowMs: number): Promise<Record<string, string>> {
  const timestamp = String(Math.floor(nowMs / 1000));
  return {
    "Content-Type": "application/json",
    [TIMESTAMP_HEADER]: timestamp,
    [SIGNATURE_HEADER]: await signAppEvent(secret, timestamp, body),
  };
}

/** Waits between attempts: the first retry after 30 s, the last after 6 h.
 *  An event still undelivered after the last is given up. */
export const RETRY_DELAYS_MS = [30_000, 2 * 60_000, 10 * 60_000, 30 * 60_000, 2 * 60 * 60_000, 6 * 60 * 60_000];

/** How long to wait before attempt `attempts + 1`, or null when the event
 *  has used every attempt. `attempts` counts the ones already made. */
export function retryDelay(attempts: number): number | null {
  return attempts >= 1 && attempts <= RETRY_DELAYS_MS.length ? RETRY_DELAYS_MS[attempts - 1] : null;
}

/** Whether an answer means "try again later": a timeout, rate limit or
 *  server error. Any other refusal (a bad signature, an unknown connection)
 *  will not change by retrying. */
export function retryableStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

/** How often a delivery looks again while the thread's privacy is being
 *  read, and how long it waits in all before giving up on the event. An app
 *  never hears of a thread that is private or not yet read. */
export const PRIVACY_POLL_MS = 20_000;
export const PRIVACY_WAIT_MS = 10 * 60_000;

/** Delivered and given-up rows are kept this long, so a Gmail history
 *  replay of the same message within it is still recognised as sent. */
export const DELIVERY_KEEP_MS = 7 * 24 * 60 * 60_000;
