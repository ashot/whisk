import { describe, expect, test } from "bun:test";
import { createSignInWatch } from "./signIn";

function harness(opts: { cached?: boolean } = {}) {
  const log: string[] = [];
  let token: string | null = "tok-1";
  const watch = createSignInWatch({
    currentToken: () => token,
    clearToken: () => {
      token = null;
      log.push("clear");
    },
    askAgain: () => log.push("ready"),
    hasCachedMail: () => !!opts.cached,
    toast: (text) => log.push(`toast:${text}`),
  });
  return {
    watch,
    log,
    handOver: (next: string) => {
      token = next;
      watch.sessionArrived();
    },
  };
}

describe("a rejected Union session", () => {
  test("drops the token and asks Union once more", () => {
    const h = harness();
    h.watch.rejected("tok-1");
    expect(h.watch.get()).toBe("retrying");
    expect(h.log).toEqual(["clear", "ready"]);
  });

  test("a fresh session that works clears the state", () => {
    const h = harness();
    h.watch.rejected("tok-1");
    h.handOver("tok-2");
    expect(h.watch.get()).toBe("ok");
  });

  test("a second rejection stays on screen without asking again", () => {
    const h = harness();
    h.watch.rejected("tok-1");
    h.handOver("tok-2");
    h.watch.rejected("tok-2");
    expect(h.watch.get()).toBe("failed");
    expect(h.log.filter((l) => l === "ready")).toHaveLength(1);
    // Even if the page keeps handing over bad tokens, no more asks this load.
    h.handOver("tok-3");
    h.watch.rejected("tok-3");
    expect(h.log.filter((l) => l === "ready")).toHaveLength(1);
    expect(h.watch.get()).toBe("failed");
  });

  test("a stale rejection for a token already replaced is ignored", () => {
    const h = harness();
    h.handOver("tok-2");
    h.watch.rejected("tok-1");
    expect(h.watch.get()).toBe("ok");
    expect(h.log).toEqual([]);
  });

  test("with mail cached on the device, the final failure says it is showing that", () => {
    const h = harness({ cached: true });
    h.watch.rejected("tok-1");
    h.handOver("tok-2");
    h.watch.rejected("tok-2");
    expect(h.log.at(-1)).toBe("toast:Union Mail couldn't sign in. Showing the mail saved on this device.");
  });

  test("subscribers hear each change once", () => {
    const h = harness();
    const seen: string[] = [];
    const off = h.watch.subscribe(() => seen.push(h.watch.get()));
    h.watch.rejected("tok-1");
    h.handOver("tok-2");
    h.handOver("tok-3");
    off();
    h.watch.rejected("tok-3");
    expect(seen).toEqual(["retrying", "ok"]);
  });
});
