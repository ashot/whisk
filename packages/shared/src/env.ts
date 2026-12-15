// The one seam where shared client logic touches the host platform. Web works
// with the defaults (localStorage, Web Crypto); native injects its own at boot
// (keychain-backed token storage, expo-crypto uuid) before rendering.

export type PlatformEnv = {
  /** Persist / clear the session token (fire-and-forget). */
  saveToken: (token: string | null) => void;
  /** A v4 uuid for client-minted ids. */
  uuid: () => string;
  /** The product name in shared copy (toasts, notification titles, account
   *  health). Each host names itself at boot: Whisk, or Union Mail in its
   *  web build (packages/web/brand.config.ts). */
  productName: string;
  /** Whether writes can reach the server right now. Only wording depends on
   *  it (a toast says "queued" offline); writes go to the outbox either way.
   *  Web reads navigator.onLine; native reports its socket. */
  isOnline: () => boolean;
};

let env: PlatformEnv = {
  productName: "Whisk",
  isOnline: () =>
    typeof navigator === "undefined" || typeof navigator.onLine !== "boolean"
      ? true
      : navigator.onLine,
  saveToken: (token) => {
    try {
      if (token) localStorage.setItem("mail:token", token);
      else localStorage.removeItem("mail:token");
    } catch {}
  },
  uuid: () => {
    try {
      return crypto.randomUUID();
    } catch {
      // Not cryptographic — client ids only need uniqueness.
      return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    }
  },
};

export function setPlatformEnv(next: Partial<PlatformEnv>): void {
  env = { ...env, ...next };
}

export function platformEnv(): PlatformEnv {
  return env;
}

/** The product name this host set, for shared copy. */
export function productName(): string {
  return env.productName;
}
