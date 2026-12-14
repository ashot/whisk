// Wires the Union frame (frame.ts) to the real app: the brand's storage
// namespace, the store's token, and the Convex client's endpoints.
import { setPlatformEnv } from "@mail/shared/src/env";
import { MAIL_PLATFORM_CONFIG } from "../store/registry";
import { mailStore } from "../store/mailStore";
import { onConvexEndpoints } from "../sync/ConvexSync";
import { startUnionFrame } from "./frame";
import { frameOptions } from "./parent";
import { unionSessionKey, unionSignIn } from "./host";

export function bootUnionFrame(): () => void {
  // Union Mail keeps its own mailbox cache and token, apart from any Whisk
  // state the same browser holds.
  MAIL_PLATFORM_CONFIG.dbName = __BRAND__.storage.storeDb;
  setPlatformEnv({
    saveToken: (token) => {
      try {
        if (token) localStorage.setItem(__BRAND__.storage.token, token);
        else localStorage.removeItem(__BRAND__.storage.token);
      } catch {}
    },
  });
  return startUnionFrame({
    win: window,
    storage: localStorage,
    sessionKey: unionSessionKey(),
    databases: [__BRAND__.storage.storeDb],
    deleteDatabase: (name) => {
      try {
        indexedDB.deleteDatabase(name);
      } catch {}
    },
    onEndpoints: onConvexEndpoints,
    getToken: () => {
      try {
        return localStorage.getItem(__BRAND__.storage.token);
      } catch {
        return null;
      }
    },
    setToken: (token) => {
      mailStore.getState().setAuthToken(token);
      if (token) unionSignIn().sessionArrived();
    },
    reload: () => window.location.reload(),
    opts: frameOptions(),
  });
}
