// Thread messages live in the store's threadMessages detail table, which the
// collection persistence does not cover. This binds that table to the
// platform cache's detail rows: every set of messages that lands in the store
// is written to disk, and opening a thread reads its cached messages back
// before the server answers. The live subscription still refreshes them; a
// cached copy only fills a slot the store has not filled yet.

export const MESSAGES_TABLE = "threadMessages";

/** The slice of the platform cache this needs (web's Dexie cache and native's
 *  KV cache both provide it). */
export type DetailCache = {
  loadDetail: (table: string, key: string) => Promise<{ value: any } | null>;
  writeDetail: (table: string, key: string, value: any) => void;
};

type Store = {
  getState: () => any;
  setState: (partial: any) => void;
  subscribe: (listener: (s: any, prev: any) => void) => () => void;
};

function openGmailId(s: any): string | null {
  const id = s.openThreadId;
  return id ? (s.threads?.[id]?.gmail_id ?? null) : null;
}

export type DetailCacheBinding = {
  unbind: () => void;
  /** Put one thread's cached messages in the store if it has none. True when
   *  the store holds messages for it afterwards. */
  warm: (gmailId: string) => Promise<boolean>;
};

export function bindDetailCache(store: Store, cache: DetailCache): DetailCacheBinding {
  // Values this binding put in the store from disk; writing them back would
  // only churn the cache.
  const fromDisk = new WeakSet<object>();
  const has = (gmailId: string) => !!store.getState()[MESSAGES_TABLE]?.[gmailId];

  const warm = (gmailId: string): Promise<boolean> => {
    if (has(gmailId)) return Promise.resolve(true);
    return cache
      .loadDetail(MESSAGES_TABLE, gmailId)
      .then((rec) => {
        const value = rec?.value;
        if (has(gmailId)) return true; // the server answered first
        if (!Array.isArray(value) || value.length === 0) return false;
        fromDisk.add(value);
        const table = store.getState()[MESSAGES_TABLE] ?? {};
        store.setState({ [MESSAGES_TABLE]: { ...table, [gmailId]: value } });
        return true;
      })
      .catch(() => false);
  };

  const unbind = store.subscribe((s, prev) => {
    const next = s[MESSAGES_TABLE];
    const before = prev[MESSAGES_TABLE];
    if (next && next !== before) {
      for (const key in next) {
        const value = next[key];
        if (value === before?.[key] || !Array.isArray(value) || fromDisk.has(value)) continue;
        cache.writeDetail(MESSAGES_TABLE, key, value);
      }
    }
    const gmailId = openGmailId(s);
    if (gmailId && gmailId !== openGmailId(prev)) void warm(gmailId);
  });

  const current = openGmailId(store.getState());
  if (current) void warm(current);
  return { unbind, warm };
}
