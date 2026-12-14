// Union Mail's boot: the framing Union page hands over the session instead of
// a Google sign-in. The frame asks for it with union-mail:ready and accepts
// union-mail:session only from window.parent at an allowed origin.
//
// Local first still holds. The last session is kept on the device, so a
// reload (or a page with no network, where Union cannot mint a session)
// renders the cached mailbox at once and drains its outbox when the socket
// comes back. Union mints a fresh token on every page load; a new token for
// the same member just replaces the old one in place.

import { allowedOrigin, confirmParentOrigin, postToParent, type FrameOptions } from "./parent";

export type UnionSession = {
  token: string;
  convexUrl: string;
  convexSiteUrl: string;
  /** Union's member id, when the page sends it. A different member on this
   *  browser gets an empty cache instead of the last member's mail. */
  unionUserId?: string;
};

type MessageLike = { data: unknown; origin: string; source: unknown };

function endpoint(value: unknown, opts: FrameOptions): string | null {
  if (typeof value !== "string" || !value) return null;
  try {
    const url = new URL(value);
    if (url.protocol === "https:") return value.replace(/\/+$/, "");
    const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    if (opts.localhost && local && url.protocol === "http:") return value.replace(/\/+$/, "");
  } catch {}
  return null;
}

/** The session in a message, or null for anything else: another window, a
 *  disallowed origin, another message type, or a malformed body. */
export function readSessionMessage(
  event: MessageLike,
  parent: unknown,
  opts: FrameOptions,
): UnionSession | null {
  if (!parent || event.source !== parent) return null;
  if (!allowedOrigin(event.origin, opts)) return null;
  const data = event.data as Record<string, unknown> | null;
  if (!data || typeof data !== "object" || data.type !== "union-mail:session") return null;
  if (typeof data.token !== "string" || !data.token) return null;
  const convexUrl = endpoint(data.convexUrl, opts);
  const convexSiteUrl = endpoint(data.convexSiteUrl, opts);
  if (!convexUrl || !convexSiteUrl) return null;
  const session: UnionSession = { token: data.token, convexUrl, convexSiteUrl };
  if (typeof data.unionUserId === "string" && data.unionUserId) session.unionUserId = data.unionUserId;
  return session;
}

/** What the device keeps between loads, besides the token itself (which the
 *  store persists under the brand's token key). */
type Stored = Omit<UnionSession, "token"> & {
  /** Set across the reload that follows a change of member. */
  purge?: boolean;
};

export type FrameDeps = {
  win: Window;
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  /** localStorage key of the stored session. */
  sessionKey: string;
  /** IndexedDB databases to drop when the member changes. */
  databases: string[];
  deleteDatabase: (name: string) => void;
  /** Whether this load already talks to that deployment. The client reads
   *  the stored one at module load, so any other needs a reload. */
  onEndpoints: (convexUrl: string, convexSiteUrl: string) => boolean;
  getToken: () => string | null;
  setToken: (token: string | null) => void;
  reload: () => void;
  opts: FrameOptions;
};

function readStored(deps: FrameDeps): Stored | null {
  try {
    const raw = deps.storage.getItem(deps.sessionKey);
    const parsed = raw ? (JSON.parse(raw) as Stored) : null;
    return parsed && typeof parsed.convexUrl === "string" && typeof parsed.convexSiteUrl === "string"
      ? parsed
      : null;
  } catch {
    return null;
  }
}

function writeStored(deps: FrameDeps, stored: Stored | null): void {
  try {
    if (stored) deps.storage.setItem(deps.sessionKey, JSON.stringify(stored));
    else deps.storage.removeItem(deps.sessionKey);
  } catch {}
}

/**
 * Run before the app mounts. Restores the last session synchronously so the
 * first render reads the cache, then listens for the page's session and asks
 * for it. Returns the listener's teardown.
 */
export function startUnionFrame(deps: FrameDeps): () => void {
  let stored = readStored(deps);
  if (stored?.purge) {
    // The last load saw a different member. Deleting before the cache opens
    // is enough: IndexedDB queues the open behind the pending delete.
    for (const name of deps.databases) deps.deleteDatabase(name);
    stored = { ...stored, purge: undefined };
    writeStored(deps, stored);
  }
  // A token with no deployment beside it is no session.
  if (!stored && deps.getToken()) deps.setToken(null);

  const onMessage = (event: MessageEvent) => {
    const session = readSessionMessage(event, deps.win.parent === deps.win ? null : deps.win.parent, deps.opts);
    if (!session) return;
    confirmParentOrigin(event.origin);
    const { token, ...where } = session;
    const memberChanged =
      !!stored && !!stored.unionUserId && !!where.unionUserId && stored.unionUserId !== where.unionUserId;
    const moved = !deps.onEndpoints(where.convexUrl, where.convexSiteUrl);
    if (memberChanged || moved) {
      // Start clean on the next load: the new member's session, and for a
      // new member none of the last one's mail.
      writeStored(deps, { ...where, purge: memberChanged || undefined });
      deps.setToken(token);
      // Storage that will not keep the session would reload forever; stay
      // on this load instead.
      if (readStored(deps)?.convexUrl === where.convexUrl) {
        deps.reload();
        return;
      }
    }
    stored = where;
    writeStored(deps, where);
    if (deps.getToken() !== token) deps.setToken(token);
  };
  deps.win.addEventListener("message", onMessage);
  postToParent({ type: "union-mail:ready" }, deps.win, deps.opts);
  return () => deps.win.removeEventListener("message", onMessage);
}
