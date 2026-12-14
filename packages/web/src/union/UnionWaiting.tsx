import React, { useSyncExternalStore } from "react";
import { BrandImage } from "./BrandImage";
import { unionSignIn } from "./host";

/** Union Mail before it has a working session: waiting for Union to hand
 *  one over, or telling the person that the one it got was refused. Opened
 *  outside Union, it says where to go. */
export function UnionWaiting(): React.ReactElement {
  const watch = unionSignIn();
  const signIn = useSyncExternalStore(watch.subscribe, watch.get);
  const framed = window.parent !== window;
  return (
    <div className="welcome" data-testid="union-waiting" data-sign-in={signIn}>
      <div className="welcome-card">
        <BrandImage className="welcome-mark" />
        <div className="welcome-title">{__BRAND__.name}</div>
        {!framed ? (
          <p className="welcome-tag">
            {__BRAND__.name} opens inside Union.{" "}
            <a href="https://unionhq.com/app/mail" target="_top">
              Go to Union
            </a>
          </p>
        ) : signIn === "ok" ? (
          <p className="welcome-tag">Waiting for Union to open your mailbox…</p>
        ) : signIn === "retrying" ? (
          <p className="welcome-tag">{__BRAND__.name} couldn't sign in. Asking Union again…</p>
        ) : (
          <>
            <p className="welcome-tag">
              {__BRAND__.name} couldn't sign in. Try again, and if it keeps happening, reload the page.
            </p>
            <div className="welcome-actions">
              <button className="welcome-primary" onClick={() => window.location.reload()}>
                Try again
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
