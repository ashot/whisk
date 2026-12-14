import { beforeEach, describe, expect, test } from "bun:test";
import { createKVCache, deriveRegistryMaps, type KVStore } from "@mail/platform";
import { bindDetailCache } from "./detailCache";
import { mailStore } from "./mailStore";
import { MAIL_PLATFORM_CONFIG } from "./registry";
import { L, type Message, type Thread } from "./types";

// The device cache is a plain key-value map here (SQLite on native); the
// cache code over it is the real one the app runs.
function memoryKV(): KVStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: async (k) => data.get(k) ?? null,
    setItem: async (k, v) => void data.set(k, v),
    removeItem: async (k) => void data.delete(k),
  };
}

const maps = deriveRegistryMaps(MAIL_PLATFORM_CONFIG.registry);
const settle = (ms = 20) => new Promise((r) => setTimeout(r, ms));

const thread: Thread = {
  _id: "srv00000000000000000000000000001",
  account_id: "acct",
  gmail_id: "gm-1",
  subject: "Enrollment",
  snippet: "tour",
  participants: [],
  message_count: 1,
  last_at: 1,
  label_ids: [L.INBOX],
  is_unread: false,
  is_starred: false,
  has_attachments: false,
  updated_at: 1,
};
const message = { gmail_id: "m-1", thread_gmail_id: "gm-1", body_text: "See you Thursday" } as unknown as Message;

beforeEach(() => {
  mailStore.setState({ threads: { [thread._id]: thread }, threadMessages: {}, openThreadId: null } as any);
});

describe("thread messages on disk", () => {
  test("messages the server sent survive a restart and fill the thread when it opens", async () => {
    const kv = memoryKV();
    const first = bindDetailCache(mailStore as never, createKVCache(MAIL_PLATFORM_CONFIG, kv, maps));
    mailStore.getState().syncDetail("threadMessages", "gm-1", [message]);
    // The cache debounces writes; the app flushes on background.
    await settle(400);
    first.unbind();
    expect([...kv.data.keys()].some((k) => k.includes("detail/threadMessages/gm-1"))).toBe(true);

    // Cold start: memory empty, same disk, no server.
    mailStore.setState({ threadMessages: {} } as any);
    const second = bindDetailCache(mailStore as never, createKVCache(MAIL_PLATFORM_CONFIG, kv, maps));
    mailStore.getState().openThread(thread._id);
    await settle();
    expect(mailStore.getState().threadMessages["gm-1"]?.[0]?.body_text).toBe("See you Thursday");
    second.unbind();
  });

  test("a server answer that lands first is not replaced by the cached copy", async () => {
    const kv = memoryKV();
    const cache = createKVCache(MAIL_PLATFORM_CONFIG, kv, maps);
    const b = bindDetailCache(mailStore as never, cache);
    mailStore.getState().syncDetail("threadMessages", "gm-1", [message]);
    cache.flushAll();
    await settle();
    mailStore.setState({ threadMessages: {} } as any);

    const fresh = { ...message, body_text: "Moved to Friday" } as Message;
    mailStore.getState().openThread(thread._id);
    mailStore.getState().syncDetail("threadMessages", "gm-1", [fresh]);
    await settle();
    expect(mailStore.getState().threadMessages["gm-1"]?.[0]?.body_text).toBe("Moved to Friday");
    b.unbind();
  });
});
