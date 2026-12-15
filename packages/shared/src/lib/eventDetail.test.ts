import { describe, expect, test } from "bun:test";
import type { Calendar, CalendarEvent } from "./calendarTypes";
import {
  calendarWriteFailure,
  calendarZoneLine,
  canRespondToEvent,
  eventWhen,
  eventThread,
  guestReplies,
  guestRepliesLine,
  inviteSubjectTitle,
  notesBlocks,
  notesPlainText,
  safeNotesHref,
  sortedGuests,
  eventHasGuests,
} from "./eventDetail";

const calendar: Calendar = {
  _id: "c1",
  account_id: "a1",
  google_id: "me@example.com",
  summary: "Me",
  access_role: "owner",
  updated_at: 0,
};

function event(overrides: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    _id: "e1",
    account_id: "a1",
    calendar_google_id: "me@example.com",
    google_id: "g1",
    summary: "Design review",
    start: 0,
    end: 3_600_000,
    all_day: false,
    status: "confirmed",
    attendees: [],
    updated_at: 0,
    ...overrides,
  };
}

describe("guests", () => {
  test("an event with only yourself on it has no guests to show", () => {
    expect(eventHasGuests([])).toBe(false);
    expect(eventHasGuests([{ email: "me@x.com", self: true, organizer: true, response_status: "accepted" }])).toBe(false);
    expect(
      eventHasGuests([
        { email: "me@x.com", self: true, organizer: true },
        { email: "ana@x.com" },
      ]),
    ).toBe(true);
    expect(eventHasGuests([{ email: "ana@x.com", organizer: true }])).toBe(true);
  });

  const attendees = [
    { email: "a@x.com", response_status: "accepted" },
    { email: "me@example.com", self: true, response_status: "tentative" },
    { email: "b@x.com" },
    { email: "boss@x.com", organizer: true, response_status: "accepted" },
    { email: "c@x.com", response_status: "declined" },
  ];

  test("counts replies, treating a missing status as awaiting", () => {
    expect(guestReplies(attendees)).toEqual({ accepted: 2, tentative: 1, declined: 1, needsAction: 1 });
    expect(guestRepliesLine(guestReplies(attendees))).toBe("2 yes · 1 maybe · 1 no · 1 awaiting");
    expect(guestRepliesLine(guestReplies([{ email: "a@x.com", response_status: "accepted" }]))).toBe("1 yes");
  });

  test("puts the organizer first, then the person, then Google's order", () => {
    expect(sortedGuests(attendees).map((g) => g.email)).toEqual([
      "boss@x.com",
      "me@example.com",
      "a@x.com",
      "b@x.com",
      "c@x.com",
    ]);
  });

  test("the person can answer only as a non-organizing guest on a writable calendar", () => {
    const invite = event({ organizer: { email: "boss@x.com" }, attendees });
    expect(canRespondToEvent(invite, calendar)).toBe(true);
    expect(canRespondToEvent(invite, { ...calendar, access_role: "reader" })).toBe(false);
    expect(canRespondToEvent(invite, undefined)).toBe(false);
    expect(canRespondToEvent({ ...invite, organizer: { email: "me@example.com", self: true } }, calendar)).toBe(false);
    expect(canRespondToEvent(event({ attendees: [{ email: "a@x.com" }] }), calendar)).toBe(false);
  });
});

describe("eventThread", () => {
  const thread = (id: string, subject: string, extra: Record<string, unknown> = {}) => ({
    _id: id,
    account_id: "a1",
    subject,
    participants: [{ email: "someone@else.com" }],
    last_at: 1,
    ...extra,
  });

  test("reads the title out of invitation subjects", () => {
    expect(inviteSubjectTitle("Invitation: Design review @ Wed Dec 17, 2025 10am - 11am (PST) (me@example.com)")).toEqual({
      title: "design review",
      invite: true,
    });
    expect(inviteSubjectTitle("Re: Updated invitation: Design review @ Thu Dec 18").title).toBe("design review");
    expect(inviteSubjectTitle("Accepted: Design review @ Wed").invite).toBe(true);
    expect(inviteSubjectTitle("Re: Design review")).toEqual({ title: "design review", invite: false });
  });

  test("finds the invitation in the same mailbox, latest first", () => {
    const threads = {
      t1: thread("t1", "Invitation: Design review @ Wed Dec 17", { last_at: 5 }),
      t2: thread("t2", "Updated invitation: Design review @ Thu Dec 18", { last_at: 9 }),
      t3: thread("t3", "Invitation: Design review @ Wed", { last_at: 99, account_id: "a2" }),
      t4: thread("t4", "Invitation: Design review v2 @ Wed", { last_at: 50 }),
    };
    expect(eventThread(threads, event())?._id).toBe("t2");
  });

  test("a plain subject match needs the organizer or a guest on the thread", () => {
    const plain = { t1: thread("t1", "Re: Design review") };
    expect(eventThread(plain, event({ organizer: { email: "boss@x.com" } }))).toBeUndefined();
    const withBoss = { t1: thread("t1", "Re: Design review", { participants: [{ email: "Boss@x.com" }] }) };
    expect(eventThread(withBoss, event({ organizer: { email: "boss@x.com" } }))?._id).toBe("t1");
  });

  test("skips deleted threads and titles too short to match on", () => {
    expect(eventThread({ t1: thread("t1", "Invitation: Design review @ Wed", { deleted: true }) }, event())).toBeUndefined();
    expect(eventThread({ t1: thread("t1", "Invitation: 1:1 @ Wed") }, event({ summary: "1" }))).toBeUndefined();
  });
});

describe("notesBlocks", () => {
  test("plain text keeps its lines, folds blank runs and links bare URLs", () => {
    const blocks = notesBlocks("Agenda\n\n\n- intro\nJoin at https://zoom.us/j/123. Thanks\n");
    expect(blocks.map((b) => b.runs.map((r) => r.text).join(""))).toEqual([
      "Agenda",
      "",
      "- intro",
      "Join at https://zoom.us/j/123. Thanks",
    ]);
    expect(blocks[3].runs).toEqual([
      { text: "Join at " },
      { text: "https://zoom.us/j/123", href: "https://zoom.us/j/123" },
      { text: ". Thanks" },
    ]);
  });

  test("links email addresses and phone numbers, not dates or short numbers", () => {
    const runs = notesBlocks("Studio (718) 635-2316, info@dance.com. Season runs to 2027-06-25, room 12345")[0].runs;
    expect(runs.filter((r) => r.href).map((r) => [r.text, r.href])).toEqual([
      ["(718) 635-2316", "tel:7186352316"],
      ["info@dance.com", "mailto:info@dance.com"],
    ]);
    expect(notesBlocks("Dial +1 415 555 0100")[0].runs[1]).toEqual({ text: "+1 415 555 0100", href: "tel:+14155550100" });
    expect(notesBlocks("https://zoom.us/j/1234567890?pwd=x")[0].runs).toEqual([
      { text: "https://zoom.us/j/1234567890?pwd=x", href: "https://zoom.us/j/1234567890?pwd=x" },
    ]);
  });

  test("Google's HTML subset becomes styled runs and list items", () => {
    const blocks = notesBlocks(
      '<b>Bring</b> the <i>deck</i>.<br>See <a href="https://example.com/doc">the doc</a><ul><li>One</li><li><u>Two</u></li></ul><ol><li>First</li></ol>',
    );
    expect(blocks).toEqual([
      { runs: [{ text: "Bring", bold: true }, { text: " the " }, { text: "deck", italic: true }, { text: "." }], depth: 0 },
      { runs: [{ text: "See " }, { text: "the doc", href: "https://example.com/doc" }], depth: 0 },
      { runs: [{ text: "One" }], depth: 0, marker: "•" },
      { runs: [{ text: "Two", underline: true }], depth: 0, marker: "•" },
      { runs: [{ text: "First" }], depth: 0, marker: "1." },
    ]);
  });

  test("nothing executable survives: scripts, handlers and unsafe links drop", () => {
    const blocks = notesBlocks(
      '<p onclick="x()">Hi <a href="javascript:alert(1)">there</a></p><script>alert(1)</script><a href="mailto:a@x.com">mail</a>',
    );
    expect(blocks).toEqual([
      { runs: [{ text: "Hi " }, { text: "there" }], depth: 0 },
      { runs: [{ text: "mail", href: "mailto:a@x.com" }], depth: 0 },
    ]);
    expect(safeNotesHref("data:text/html,hi")).toBeUndefined();
    expect(safeNotesHref(" https://ok.com ")).toBe("https://ok.com");
  });

  test("decodes entities and drops Google Meet's rule lines", () => {
    const blocks = notesBlocks("<p>Q&amp;A &lt;3 &#8212; done</p><p>-::~:~::~:~::-</p>");
    expect(blocks).toEqual([{ runs: [{ text: "Q&A <3 — done" }], depth: 0 }]);
    expect(notesBlocks("-::~:~::~:~:~:~::-\nJoin")).toEqual([{ runs: [{ text: "Join" }], depth: 0 }]);
  });

  test("plain text for sharing", () => {
    expect(notesPlainText("<ul><li>One</li><li>Two</li></ul>")).toBe("• One\n• Two");
  });
});

// ————— when —————

// Intl puts narrow and thin spaces around times and ranges; compare words.
const plain = (text: string) => text.replace(/[   ]/g, " ");
const when = (...args: Parameters<typeof eventWhen>) => {
  const value = eventWhen(...args);
  return { ...value, date: plain(value.date), time: plain(value.time) };
};
const utc = (iso: string) => Date.parse(`${iso}Z`);
const NOW = utc("2026-12-15T12:00:00");

for (const zone of ["America/New_York", "Asia/Tokyo"]) {
  describe(`eventWhen in ${zone}`, () => {
    const at = { zone, locale: "en-US" };
    // Hours the zone is ahead of UTC in December.
    const offset = zone === "Asia/Tokyo" ? 9 : -5;
    const local = (iso: string) => utc(iso) - offset * 3_600_000;

    test("a one-day all-day event is that UTC day, whatever the zone", () => {
      const day = { start: utc("2026-12-18T00:00:00"), end: utc("2026-12-19T00:00:00"), all_day: true };
      expect(when(day, NOW, at)).toEqual({ date: "Friday, December 18", time: "All day" });
    });

    test("a three-day all-day event across New Year ends on its last day, with years", () => {
      const span = { start: utc("2026-12-30T00:00:00"), end: utc("2027-01-02T00:00:00"), all_day: true };
      expect(when(span, NOW, at)).toEqual({
        date: "Wed, Dec 30, 2026 – Fri, Jan 1, 2027",
        time: "All day · 3 days",
      });
    });

    test("a timed event crossing local midnight shows both days", () => {
      const start = local("2026-12-21T23:00:00");
      expect(when({ start, end: start + 2 * 3_600_000, all_day: false }, NOW, at)).toEqual({
        date: "Mon, Dec 21, 11:00 PM –",
        time: "Tue, Dec 22, 1:00 AM",
      });
    });

    test("a timed event inside one day reads as a range with its length", () => {
      const start = local("2026-12-21T09:00:00");
      const value = when({ start, end: start + 90 * 60_000, all_day: false }, NOW, at);
      expect(value.date).toBe("Monday, December 21");
      expect(value.time).toMatch(/^9:00( AM)? – 10:30 AM$/);
      expect(value.duration).toBe("1h 30m");
    });

    test("a calendar in another zone adds its own clock; the device's zone adds nothing", () => {
      const start = local("2026-12-21T09:00:00");
      const event = { start, end: start + 3_600_000, all_day: false };
      const london = calendarZoneLine(event, { time_zone: "Europe/London" }, at);
      expect(london && plain(london)).toBe(
        zone === "Asia/Tokyo" ? "12:00 AM – 1:00 AM London time" : "2:00 PM – 3:00 PM London time",
      );
      expect(calendarZoneLine(event, { time_zone: zone }, at)).toBeNull();
      expect(calendarZoneLine({ ...event, all_day: true }, { time_zone: "Europe/London" }, at)).toBeNull();
      expect(calendarZoneLine(event, undefined, at)).toBeNull();
    });

    test("a UTC calendar gets no line; another fixed offset reads as its abbreviation", () => {
      const start = local("2026-12-21T09:00:00");
      const event = { start, end: start + 30 * 60_000, all_day: false };
      // A calendar left on UTC (a team or service calendar) is a default
      // nobody chose, so a second time line on every meeting is noise.
      for (const name of ["UTC", "Etc/UTC", "Etc/UCT", "Etc/GMT", "GMT", "Etc/Universal", "Etc/GMT+0"]) {
        expect(calendarZoneLine(event, { time_zone: name }, at)).toBeNull();
      }
      const minus5 = zone === "Asia/Tokyo" ? "7:00 PM – 7:30 PM" : "9:00 AM – 9:30 AM";
      if (zone === "America/New_York") expect(calendarZoneLine(event, { time_zone: "Etc/GMT+5" }, at)).toBeNull();
      else expect(plain(calendarZoneLine(event, { time_zone: "Etc/GMT+5" }, at) ?? "")).toBe(`${minus5} GMT-5`);
    });
  });
}

describe("calendarWriteFailure", () => {
  const own = { all_day: false, organizer: { email: "me@example.com", self: true }, attendees: [] };
  const invite = {
    all_day: false,
    organizer: { email: "host@example.com" },
    attendees: [{ email: "me@example.com", self: true }],
  };
  const patch400 =
    "Calendar PATCH /calendar/v3/calendars/ashot%40almostcandid.com/events/67dae8 failed (400): Invalid start time.";

  test("names a refused switch to all day and offers no retry", () => {
    expect(calendarWriteFailure(patch400, { ...own, all_day: true })).toEqual({
      what: "edit",
      title: "Google didn’t accept changing this to an all-day event.",
      retryable: false,
    });
    expect(calendarWriteFailure(patch400, own).title).toBe("Google didn’t accept the new time.");
  });

  test("names the write from the request", () => {
    expect(calendarWriteFailure("Calendar PATCH /x failed (403): Forbidden", invite)).toMatchObject({
      what: "reply",
      title: "Google didn’t accept your reply.",
      retryable: false,
    });
    expect(calendarWriteFailure("Calendar DELETE /x failed (404): Not Found", own)).toMatchObject({
      what: "delete",
      title: "Google didn’t delete this event.",
      detail: "It’s no longer in Google Calendar.",
      retryable: false,
    });
    expect(calendarWriteFailure("Calendar POST /x failed (400): Bad Request", own).title).toBe(
      "Google didn’t add this event.",
    );
  });

  test("Google's own trouble and the network can be retried", () => {
    for (const status of [500, 503, 429, 408]) {
      expect(calendarWriteFailure(`Calendar PATCH /x failed (${status})`, own).retryable).toBe(true);
    }
    expect(calendarWriteFailure("Calendar PATCH /x failed (412): Precondition Failed", own).retryable).toBe(true);
    expect(calendarWriteFailure("Calendar write abandoned after repeated pump crashes")).toMatchObject({
      title: "Your change didn’t reach Google Calendar.",
      retryable: true,
    });
    expect(calendarWriteFailure("This event is no longer editable by you").retryable).toBe(false);
  });

  test("never shows the raw request", () => {
    const failure = calendarWriteFailure(patch400);
    expect(`${failure.title} ${failure.detail ?? ""}`).not.toMatch(/PATCH|calendar\/v3|400/);
  });
});
