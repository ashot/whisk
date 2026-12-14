// Whether Union Mail's session token works. The backend rejects a token it
// does not know (revoked, minted for another deployment): the roster query
// fails, and without a roster the app would paint nothing. Instead the frame
// says so, drops the token, and asks Union once more for a fresh session.
// One retry per page load: a second rejection stays on screen with a button,
// so a page that keeps handing over a bad token cannot loop.

export type SignInState = "ok" | "retrying" | "failed";

export type SignInDeps = {
  /** The token the app holds now. */
  currentToken: () => string | null;
  /** Drop the rejected token (the cached mailbox stays). */
  clearToken: () => void;
  /** Ask the page for a fresh session (union-mail:ready). */
  askAgain: () => void;
  /** Mail cached on this device, which keeps showing without a session. */
  hasCachedMail: () => boolean;
  toast: (text: string) => void;
};

export function createSignInWatch(deps: SignInDeps) {
  let state: SignInState = "ok";
  let retried = false;
  const listeners = new Set<() => void>();
  const set = (next: SignInState) => {
    if (next === state) return;
    state = next;
    for (const listener of listeners) listener();
  };
  return {
    get: (): SignInState => state,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    /** The backend refused `token`. Ignored when the app has moved on to
     *  another token since the query started. */
    rejected(token: string): void {
      if (!token || deps.currentToken() !== token) return;
      deps.clearToken();
      if (retried) {
        set("failed");
        if (deps.hasCachedMail()) deps.toast("Union Mail couldn't sign in. Showing the mail saved on this device.");
        return;
      }
      retried = true;
      set("retrying");
      deps.askAgain();
    },
    /** The page handed over a session; it is checked like any other. */
    sessionArrived(): void {
      set("ok");
    },
  };
}

export type SignInWatch = ReturnType<typeof createSignInWatch>;
