import { afterEach, describe, expect, test } from "bun:test";
import { productName, setPlatformEnv } from "./env";
import { accountHealth } from "./lib/accountHealth";
import { describePermission, notificationContent } from "./lib/notifications";
import { mailStore } from "./store/mailStore";
import { L, type Account, type Thread } from "./store/types";

// Shared copy names the product through the platform seam: Whisk's wording is
// unchanged by default, and a host that names itself (Union Mail's web build)
// gets its own name in every one of these strings.

afterEach(() => setPlatformEnv({ productName: "Whisk" }));

const revoked: Account = {
  _id: "acct",
  email: "me@example.com",
  provider: "gmail",
  sync_status: "error",
  sync_error: "invalid_grant",
  updated_at: 0,
};

const thread: Thread = {
  _id: "t1",
  account_id: "acct",
  gmail_id: "gm-1",
  subject: "Hello",
  snippet: "hi",
  participants: [{ name: "Ada", email: "ada@example.com" }],
  message_count: 1,
  last_at: 1,
  label_ids: [L.INBOX],
  is_unread: true,
  is_starred: false,
  has_attachments: false,
  updated_at: 1,
};

function lastToast(): string | undefined {
  const toasts = mailStore.getState().toasts as Array<{ text: string }>;
  return toasts[toasts.length - 1]?.text;
}

function seedStore(): void {
  mailStore.setState({
    threads: {},
    toasts: [],
    selected: {},
    pending: {},
    focusedThreadId: null,
    openThreadId: null,
    activeView: "inbox",
    accountScope: "all",
    accounts: { acct: { ...revoked, sync_status: "idle", sync_error: undefined } } as any,
  });
  mailStore.getState().syncTable("threads", [thread]);
}

describe("Whisk's wording by default", () => {
  test("the default product is Whisk", () => {
    expect(productName()).toBe("Whisk");
  });

  test("account health, notifications and toasts read exactly as before", () => {
    expect(accountHealth(revoked).detail).toBe("Google revoked Whisk's access. Reconnect to resume syncing.");
    expect(notificationContent(thread, { preview: "none", senderLine: "Ada" }).title).toBe("Whisk");
    expect(describePermission("prompt").body).toBe("Until you allow them, Whisk cannot show a notification at all.");
    expect(describePermission("unknown" as never).body).toBe("Send a test and Whisk will report what actually happened.");

    seedStore();
    mailStore.getState().watchReply(Date.now() + 1000, ["t1"]);
    expect(lastToast()).toBe("Watching — Whisk nudges you if nobody replies");
    mailStore.getState().fileUnder(null, ["t1"]);
    expect(lastToast()).toBe("Moved to Primary — Whisk will remember");
  });
});

describe("a host that names itself", () => {
  test("every shared string carries its name", () => {
    setPlatformEnv({ productName: "Union Mail" });
    expect(accountHealth(revoked).detail).toBe("Google revoked Union Mail's access. Reconnect to resume syncing.");
    expect(notificationContent(thread, { preview: "none", senderLine: "Ada" }).title).toBe("Union Mail");
    expect(describePermission("silenced").title).toBe("Your system is not showing Union Mail's notifications");
    expect(describePermission("unknown" as never).body).toBe("Send a test and Union Mail will report what actually happened.");

    seedStore();
    mailStore.getState().watchReply(Date.now() + 1000, ["t1"]);
    expect(lastToast()).toBe("Watching — Union Mail nudges you if nobody replies");
    mailStore.getState().fileUnder(null, ["t1"]);
    expect(lastToast()).toBe("Moved to Primary — Union Mail will remember");
  });
});
