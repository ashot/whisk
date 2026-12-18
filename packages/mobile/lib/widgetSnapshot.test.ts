import { describe, expect, test } from "bun:test";
import { localDateTime, localDayStart } from "@mail/shared/src/lib/calendar";
import { WIDGET_THREADS, widgetSnapshot } from "./widgetSnapshot";

const DAY = "2026-12-18";
const now = localDateTime(DAY, "10:00");

const account = { _id: "a1", email: "me@example.com", provider: "google", calendar_enabled: true, created_at: 1 };

function thread(id: string, over: Record<string, unknown> = {}) {
  return {
    _id: id,
    account_id: "a1",
    gmail_id: `g-${id}`,
    subject: `Subject ${id}`,
    snippet: `Snippet ${id}`,
    participants: [{ email: "me@example.com" }, { name: "Maya Lin", email: "maya@example.com" }],
    message_count: 1,
    last_at: 1_000,
    label_ids: ["INBOX"],
    is_unread: false,
    is_starred: false,
    has_attachments: false,
    updated_at: 1,
    ...over,
  };
}

function event(id: string, start: number, end: number, over: Record<string, unknown> = {}) {
  return {
    _id: id,
    account_id: "a1",
    calendar_google_id: "primary",
    google_id: id,
    summary: `Event ${id}`,
    start,
    end,
    all_day: false,
    status: "confirmed",
    attendees: [],
    updated_at: 1,
    ...over,
  };
}

function state(over: Record<string, unknown> = {}) {
  return {
    authToken: "t",
    accounts: { a1: account },
    threads: {},
    labels: {},
    reminders: {},
    searchHits: {},
    clientState: {},
    calendars: {
      c1: { _id: "c1", account_id: "a1", google_id: "primary", summary: "Me", color: "#a4bdfc", primary: true, access_role: "owner", updated_at: 1 },
    },
    events: {},
    ...over,
  };
}

describe("widgetSnapshot", () => {
  test("signed in means a mailbox in the local store, token or not", () => {
    const snap = widgetSnapshot(state({ authToken: null, accounts: {} }), now);
    expect(widgetSnapshot(state({ authToken: null }), now).signedIn).toBe(true);
    expect(snap.signedIn).toBe(false);
    expect(snap.mail).toEqual({ unread: 0, total: 0, threads: [] });
  });

  test("the important inbox, newest first, capped, with the unread count over all of it", () => {
    const threads: Record<string, any> = {};
    for (let i = 0; i < 12; i++) threads[`t${i}`] = thread(`t${i}`, { last_at: 1_000 + i, is_unread: i % 2 === 0 });
    threads.archived = thread("archived", { label_ids: [], last_at: 9_999, is_unread: true });
    threads.other = thread("other", { lens_marks: { important: false }, last_at: 9_998, is_unread: true });
    const snap = widgetSnapshot(state({ threads }), now);
    expect(snap.mail.total).toBe(12);
    expect(snap.mail.unread).toBe(6);
    expect(snap.mail.threads).toHaveLength(WIDGET_THREADS);
    expect(snap.mail.threads[0]).toMatchObject({ id: "t11", from: "me, Maya", subject: "Subject t11", unread: false });
    expect(snap.mail.threads[0].hue).toBeGreaterThanOrEqual(15);
  });

  test("events from today through the horizon, declined and hidden ones left out, colors made legible", () => {
    const at = (time: string, day = DAY) => localDateTime(day, time);
    const events = {
      past: event("past", at("08:00"), at("09:00")),
      soon: event("soon", at("11:00"), at("11:30"), { conference_url: "https://meet.google.com/abc-defg-hij", my_response: "needsAction" }),
      declined: event("declined", at("12:00"), at("13:00"), { my_response: "declined" }),
      yesterday: event("yesterday", at("11:00", "2026-12-17"), at("12:00", "2026-12-17")),
      far: event("far", at("11:00", "2027-01-10"), at("12:00", "2027-01-10")),
      hidden: event("hidden", at("14:00"), at("15:00"), { calendar_google_id: "other" }),
      // All-day events are stored as UTC midnights.
      holiday: event("holiday", Date.parse(`${DAY}T00:00:00Z`), Date.parse("2026-12-19T00:00:00Z"), { all_day: true }),
    };
    const snap = widgetSnapshot(state({ events }), now);
    expect(snap.events.map((e) => e.id)).toEqual(["holiday", "past", "soon"]);
    const holiday = snap.events[0];
    expect(holiday.start).toBe(localDayStart(DAY));
    expect(holiday.end).toBe(localDayStart("2026-12-19"));
    const soon = snap.events[2];
    expect(soon.join).toBe("https://meet.google.com/abc-defg-hij");
    expect(soon.response).toBe("needsAction");
    // Google's pale blue is darkened to read on the light paper.
    expect(soon.color).not.toBe("#a4bdfc");
    expect(snap.events[1].response).toBeUndefined();
  });
});
