import { beforeEach, describe, expect, test } from "bun:test";
import { allowedOrigin, frameOptions, parentOrigins, postToParent, resetParentOrigin } from "./parent";
import { readSessionMessage, startUnionFrame, type FrameDeps } from "./frame";

const PROD = { localhost: false, devHosts: false };
const DEV = { localhost: true, devHosts: true };
const ON_DEV_HOST = { localhost: false, devHosts: true };

const SESSION = {
  type: "union-mail:session",
  token: "tok-1",
  convexUrl: "https://union-mail.convex.cloud",
  convexSiteUrl: "https://union-mail.convex.site",
};

describe("allowedOrigin", () => {
  test("Union's origin only, in a production build", () => {
    expect(allowedOrigin("https://unionhq.com", PROD)).toBe(true);
    expect(allowedOrigin("https://evil.example", PROD)).toBe(false);
    expect(allowedOrigin("http://unionhq.com", PROD)).toBe(false);
    expect(allowedOrigin("https://unionhq.com.evil.example", PROD)).toBe(false);
    expect(allowedOrigin("http://localhost:3000", PROD)).toBe(false);
  });

  test("Union's dev hosts only outside production or on a dev host", () => {
    for (const origin of ["https://local.unionhq.com", "https://ashot.local.unionhq.com", "https://a.b.local.unionhq.com"]) {
      expect(allowedOrigin(origin, PROD)).toBe(false);
      expect(allowedOrigin(origin, DEV)).toBe(true);
      expect(allowedOrigin(origin, ON_DEV_HOST)).toBe(true);
    }
    expect(allowedOrigin("http://local.unionhq.com", DEV)).toBe(false);
    expect(allowedOrigin("https://local.unionhq.com.evil.example", DEV)).toBe(false);
    expect(allowedOrigin("https://evillocal.unionhq.com", DEV)).toBe(false);
    expect(allowedOrigin("https://local.unionhq.com:8443", DEV)).toBe(true);
    // A dev host does not open localhost.
    expect(allowedOrigin("http://localhost:3000", ON_DEV_HOST)).toBe(false);
    expect(allowedOrigin("https://unionhq.com", ON_DEV_HOST)).toBe(true);
  });

  test("localhost on any port when the build allows it", () => {
    expect(allowedOrigin("http://localhost:3000", DEV)).toBe(true);
    expect(allowedOrigin("http://127.0.0.1:8080", DEV)).toBe(true);
    expect(allowedOrigin("http://localhost.evil.example", DEV)).toBe(false);
    expect(allowedOrigin("null", DEV)).toBe(false);
  });
});

describe("readSessionMessage", () => {
  const parent = {};
  const event = (over: Partial<{ data: unknown; origin: string; source: unknown }> = {}) => ({
    data: SESSION,
    origin: "https://unionhq.com",
    source: parent,
    ...over,
  });

  test("accepts the session from the parent at Union's origin", () => {
    expect(readSessionMessage(event(), parent, PROD)).toEqual({
      token: "tok-1",
      convexUrl: "https://union-mail.convex.cloud",
      convexSiteUrl: "https://union-mail.convex.site",
    });
  });

  test("carries the member id when the page sends one", () => {
    const got = readSessionMessage(event({ data: { ...SESSION, unionUserId: "u1" } }), parent, PROD);
    expect(got?.unionUserId).toBe("u1");
  });

  test("ignores any window but the parent", () => {
    expect(readSessionMessage(event({ source: {} }), parent, PROD)).toBeNull();
    // Not framed: there is no parent to trust.
    expect(readSessionMessage(event(), null, PROD)).toBeNull();
  });

  test("ignores a disallowed origin", () => {
    expect(readSessionMessage(event({ origin: "https://evil.example" }), parent, PROD)).toBeNull();
    expect(readSessionMessage(event({ origin: "http://localhost:3000" }), parent, PROD)).toBeNull();
  });

  test("ignores other messages and malformed sessions", () => {
    expect(readSessionMessage(event({ data: { type: "union-mail:other" } }), parent, PROD)).toBeNull();
    expect(readSessionMessage(event({ data: "union-mail:session" }), parent, PROD)).toBeNull();
    expect(readSessionMessage(event({ data: { ...SESSION, token: "" } }), parent, PROD)).toBeNull();
    expect(readSessionMessage(event({ data: { ...SESSION, convexUrl: "javascript:alert(1)" } }), parent, PROD)).toBeNull();
    // Plain http deployments only from a localhost build.
    const local = { ...SESSION, convexUrl: "http://127.0.0.1:3210", convexSiteUrl: "http://127.0.0.1:3211" };
    expect(readSessionMessage(event({ data: local }), parent, PROD)).toBeNull();
    expect(readSessionMessage(event({ data: local, origin: "http://localhost:4000" }), parent, DEV)?.convexUrl).toBe(
      "http://127.0.0.1:3210",
    );
  });
});

/** A framed window double: a parent that records what it was sent, and a
 *  message channel the test drives. */
function fakeFrame(opts = PROD, ancestor = "https://unionhq.com") {
  const sent: Array<{ message: unknown; origin: string }> = [];
  const parent = { postMessage: (message: unknown, origin: string) => sent.push({ message, origin }) };
  const listeners: Array<(e: MessageEvent) => void> = [];
  const win = {
    parent,
    location: { ancestorOrigins: { length: 1, 0: ancestor } },
    document: { referrer: "" },
    addEventListener: (_: string, fn: (e: MessageEvent) => void) => listeners.push(fn),
    removeEventListener: (_: string, fn: (e: MessageEvent) => void) => listeners.splice(listeners.indexOf(fn), 1),
  } as unknown as Window;
  const deliver = (data: unknown, origin = "https://unionhq.com", source: unknown = parent) =>
    listeners.forEach((fn) => fn({ data, origin, source } as MessageEvent));

  const store = new Map<string, string>();
  const state = { token: null as string | null, reloads: 0, deleted: [] as string[], endpoint: "" };
  const deps: FrameDeps = {
    win,
    storage: {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => void store.set(k, v),
      removeItem: (k) => void store.delete(k),
    },
    sessionKey: "union-mail:session",
    databases: ["union-mail-store"],
    deleteDatabase: (name) => state.deleted.push(name),
    onEndpoints: (url) => state.endpoint === url,
    getToken: () => state.token,
    setToken: (t) => {
      state.token = t;
    },
    reload: () => {
      state.reloads++;
    },
    opts,
  };
  return { deps, sent, deliver, store, state, listeners };
}

describe("startUnionFrame", () => {
  beforeEach(() => resetParentOrigin());

  test("asks the parent for a session, addressed to Union's origin", () => {
    const f = fakeFrame();
    startUnionFrame(f.deps);
    expect(f.sent).toEqual([{ message: { type: "union-mail:ready" }, origin: "https://unionhq.com" }]);
  });

  test("never addresses a framing origin it does not trust", () => {
    const f = fakeFrame(PROD, "https://evil.example");
    startUnionFrame(f.deps);
    expect(f.sent.map((s) => s.origin)).toEqual(["https://unionhq.com"]);
  });

  test("a first session on the build's deployment signs in without a reload", () => {
    const f = fakeFrame();
    f.state.endpoint = SESSION.convexUrl;
    startUnionFrame(f.deps);
    f.deliver(SESSION);
    expect(f.state.token).toBe("tok-1");
    expect(f.state.reloads).toBe(0);
    expect(JSON.parse(f.store.get("union-mail:session")!)).toEqual({
      convexUrl: SESSION.convexUrl,
      convexSiteUrl: SESSION.convexSiteUrl,
    });
  });

  test("a session on another deployment is stored, then the frame reloads onto it", () => {
    const f = fakeFrame();
    f.state.endpoint = "https://other.convex.cloud";
    startUnionFrame(f.deps);
    f.deliver(SESSION);
    expect(f.state.reloads).toBe(1);
    expect(f.state.token).toBe("tok-1");
    expect(JSON.parse(f.store.get("union-mail:session")!).convexUrl).toBe(SESSION.convexUrl);
  });

  test("storage that cannot keep the session does not reload forever", () => {
    const f = fakeFrame();
    f.state.endpoint = "https://other.convex.cloud";
    f.deps.storage.setItem = () => {
      throw new Error("quota");
    };
    startUnionFrame(f.deps);
    f.deliver(SESSION);
    expect(f.state.reloads).toBe(0);
    expect(f.state.token).toBe("tok-1");
  });

  test("a fresh token for the same member replaces the old one in place", () => {
    const f = fakeFrame();
    f.state.endpoint = SESSION.convexUrl;
    f.store.set("union-mail:session", JSON.stringify({ convexUrl: SESSION.convexUrl, convexSiteUrl: SESSION.convexSiteUrl, unionUserId: "u1" }));
    f.state.token = "tok-old";
    startUnionFrame(f.deps);
    // The cached session is kept: the app renders from the cache offline.
    expect(f.state.token).toBe("tok-old");
    f.deliver({ ...SESSION, token: "tok-new", unionUserId: "u1" });
    expect(f.state.token).toBe("tok-new");
    expect(f.state.reloads).toBe(0);
    expect(f.state.deleted).toEqual([]);
  });

  test("a different member gets an empty cache after one reload", () => {
    const f = fakeFrame();
    f.state.endpoint = SESSION.convexUrl;
    f.store.set("union-mail:session", JSON.stringify({ convexUrl: SESSION.convexUrl, convexSiteUrl: SESSION.convexSiteUrl, unionUserId: "u1" }));
    f.state.token = "tok-u1";
    startUnionFrame(f.deps);
    f.deliver({ ...SESSION, token: "tok-u2", unionUserId: "u2" });
    expect(f.state.reloads).toBe(1);
    expect(f.state.token).toBe("tok-u2");

    // The next load drops the old member's database before the cache opens.
    const next = fakeFrame();
    next.store.set("union-mail:session", f.store.get("union-mail:session")!);
    startUnionFrame(next.deps);
    expect(next.state.deleted).toEqual(["union-mail-store"]);
    expect(JSON.parse(next.store.get("union-mail:session")!).purge).toBeUndefined();
  });

  test("ignores sessions from anyone but the parent at Union's origin", () => {
    const f = fakeFrame();
    f.state.endpoint = SESSION.convexUrl;
    startUnionFrame(f.deps);
    f.deliver(SESSION, "https://evil.example");
    f.deliver(SESSION, "https://unionhq.com", {});
    expect(f.state.token).toBeNull();
  });

  test("a stray token with no stored deployment is dropped at boot", () => {
    const f = fakeFrame();
    f.state.token = "tok-orphan";
    startUnionFrame(f.deps);
    expect(f.state.token).toBeNull();
  });

  test("after a session, replies go only to the origin that sent it", () => {
    const f = fakeFrame(DEV, "http://localhost:4000");
    f.state.endpoint = SESSION.convexUrl;
    startUnionFrame(f.deps);
    expect(f.sent.map((s) => s.origin)).toEqual(["http://localhost:4000", "https://unionhq.com"]);
    f.deliver(SESSION, "http://localhost:4000");
    f.sent.length = 0;
    postToParent({ type: "union-mail:reconnect", email: "a@b.co" }, f.deps.win, DEV);
    expect(f.sent).toEqual([{ message: { type: "union-mail:reconnect", email: "a@b.co" }, origin: "http://localhost:4000" }]);
    expect(parentOrigins(f.deps.win, DEV)).toEqual(["http://localhost:4000"]);
  });
});

describe("postToParent", () => {
  test("does nothing when the app is not framed", () => {
    const sent: unknown[] = [];
    const win = { postMessage: (m: unknown) => sent.push(m) } as unknown as Window;
    (win as any).parent = win;
    postToParent({ type: "union-mail:ready" }, win, PROD);
    expect(sent).toEqual([]);
  });
});

describe("frameOptions", () => {
  const win = (origin: string, ancestor?: string) =>
    ({ location: { origin, ancestorOrigins: ancestor ? { length: 1, 0: ancestor } : { length: 0 } } }) as unknown as Window;

  test("a production build on unionhq.com trusts no dev host", () => {
    const opts = frameOptions(win("https://unionhq.com", "https://unionhq.com"));
    expect(opts.devHosts).toBe(opts.localhost);
  });

  test("served or framed by a dev host, it trusts dev hosts but not localhost", () => {
    for (const w of [win("https://local.unionhq.com"), win("https://cdn.example", "https://ashot.local.unionhq.com")]) {
      const opts = frameOptions(w);
      expect(opts.devHosts).toBe(true);
    }
  });
});
