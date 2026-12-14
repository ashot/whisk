// The Union Mail frame's ties to its host page that the rest of the app
// reaches: where the last session is kept, and reconnecting through Union.
// There is no sign-out here: a member signs out of Union, not of Mail. Kept apart from boot.ts so ConvexSync can import it without
// a cycle (boot.ts imports ConvexSync).
import { mailStore } from "../store/mailStore";
import { postToParent } from "./parent";
import { createSignInWatch, type SignInWatch } from "./signIn";

/** localStorage key of the last session (frame.ts writes it). */
export function unionSessionKey(): string {
  return `${__BRAND__.storage.auth}:session`;
}

/** The deployment the page named last, read once at module load so the
 *  Convex client opens on it before any message arrives. */
export function storedUnionEndpoint(key: "convexUrl" | "convexSiteUrl"): string | undefined {
  try {
    const raw = localStorage.getItem(unionSessionKey());
    const value = raw ? (JSON.parse(raw) as Record<string, unknown>)[key] : undefined;
    return typeof value === "string" && value ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Ask Union to restore Gmail access for a mailbox. Union runs its own
 *  Google consent; the account row reports healthy again once it has. */
export function reconnectThroughUnion(email?: string): void {
  postToParent(email ? { type: "union-mail:reconnect", email } : { type: "union-mail:reconnect" });
}

let signIn: SignInWatch | null = null;

/** Whether the session token works (signIn.ts), made on first use so the
 *  whisk.email build never carries it. */
export function unionSignIn(): SignInWatch {
  return (signIn ??= createSignInWatch({
    currentToken: () => mailStore.getState().authToken,
    clearToken: () => mailStore.getState().setAuthToken(null),
    askAgain: () => postToParent({ type: "union-mail:ready" }),
    hasCachedMail: () => Object.keys(mailStore.getState().accounts).length > 0,
    toast: (text) => mailStore.getState().pushToast(text, "error"),
  }));
}
