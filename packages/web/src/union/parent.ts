// Union Mail runs framed by Union's /app/mail page. These are the frame's
// side of the conversation with that page: who may talk to it, and how it
// talks back. No app imports, so ConvexSync can reach it without a cycle.

/** Union's production origin. The page frames /mail-app/ from the same origin. */
export const UNION_ORIGINS: readonly string[] = ["https://unionhq.com"];

export type FrameOptions = {
  /** Also trust http(s)://localhost and 127.0.0.1 on any port. On in dev and
   *  in builds made with VITE_UNION_LOCALHOST=1; never in a production build. */
  localhost: boolean;
  /** Also trust Union's dev hosts, https://local.unionhq.com and any
   *  https://<name>.local.unionhq.com. On wherever localhost is, and in any
   *  build that a dev host serves or frames. */
  devHosts: boolean;
};

/** Union's dev hosts: local.unionhq.com and its subdomains, over https. */
export function isUnionDevHost(origin: string): boolean {
  try {
    const url = new URL(origin);
    return (
      url.protocol === "https:" &&
      url.origin === origin &&
      (url.hostname === "local.unionhq.com" || url.hostname.endsWith(".local.unionhq.com"))
    );
  } catch {
    return false;
  }
}

export function frameOptions(win: Window = window): FrameOptions {
  const env = (import.meta as any).env ?? {};
  const localhost = !!env.DEV || env.VITE_UNION_LOCALHOST === "1";
  // The browser, not the page, reports who frames us, so a production
  // build on a dev host can trust that host without trusting it anywhere else.
  const ancestors = (win.location as Location & { ancestorOrigins?: DOMStringList }).ancestorOrigins;
  const onDevHost =
    isUnionDevHost(win.location.origin) || (!!ancestors && ancestors.length > 0 && isUnionDevHost(ancestors[0]));
  return { localhost, devHosts: localhost || onDevHost };
}

export function allowedOrigin(origin: string, opts: FrameOptions): boolean {
  if (UNION_ORIGINS.includes(origin)) return true;
  if (opts.devHosts && isUnionDevHost(origin)) return true;
  if (!opts.localhost) return false;
  try {
    const url = new URL(origin);
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      (url.hostname === "localhost" || url.hostname === "127.0.0.1") &&
      url.origin === origin
    );
  } catch {
    return false;
  }
}

export type FrameMessage =
  | { type: "union-mail:ready" }
  | { type: "union-mail:reconnect"; email?: string };

// The origin that handed over the accepted session; until then, the origins
// the browser says framed us (ancestorOrigins, referrer) that pass the check.
let confirmedOrigin: string | null = null;

export function confirmParentOrigin(origin: string): void {
  confirmedOrigin = origin;
}

export function parentOrigins(win: Window, opts: FrameOptions): string[] {
  if (confirmedOrigin) return [confirmedOrigin];
  const seen: string[] = [];
  const ancestors = (win.location as Location & { ancestorOrigins?: DOMStringList }).ancestorOrigins;
  if (ancestors && ancestors.length > 0) seen.push(ancestors[0]);
  try {
    if (win.document.referrer) seen.push(new URL(win.document.referrer).origin);
  } catch {}
  seen.push(...UNION_ORIGINS);
  return [...new Set(seen)].filter((origin) => allowedOrigin(origin, opts));
}

/** Post to the framing page, addressed only to an allowed origin. A no-op
 *  when the app is not framed. */
export function postToParent(message: FrameMessage, win: Window = window, opts = frameOptions()): void {
  if (win.parent === win) return;
  for (const origin of parentOrigins(win, opts)) {
    try {
      win.parent.postMessage(message, origin);
    } catch {}
  }
}

/** Test seam: forget the confirmed origin. */
export function resetParentOrigin(): void {
  confirmedOrigin = null;
}
