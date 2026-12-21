import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { Command } from "commander";
import { ConvexHttpClient } from "convex/browser";
import { getFunctionName } from "convex/server";
import { registerCalendar } from "./commands/calendar";

const accounts = ["a", "b"].map(id => ({ _id: id, email: `${id}@example.com`, provider: "demo" }));
const calendars = accounts.map(a => ({ _id: `c-${a._id}`, account_id: a._id, google_id: "work", summary: "Work", access_role: "owner", primary: true }));
const events = accounts.map(a => ({ _id: `e-${a._id}`, account_id: a._id, calendar_google_id: "work", start: Date.now(), end: Date.now() + 3600000, summary: "Review", status: "confirmed", all_day: false, attendees: [] as any[] })) as any[];
const pristine = events.map(e => ({ ...e }));
let output: string[];
let dispatched: Array<{ action: string; args: any }>;
let cleanup: () => void;

beforeEach(() => {
  const previousToken = process.env.WHISK_TOKEN;
  process.env.WHISK_TOKEN = "test-only";
  output = [];
  dispatched = [];
  events.splice(0, events.length, ...pristine.map(e => ({ ...e })));
  const log = spyOn(console, "log").mockImplementation(value => { output.push(String(value)); });
  const query = spyOn(ConvexHttpClient.prototype, "query").mockImplementation(async ref => {
    switch (getFunctionName(ref)) {
      case "sync:getAccount": return { accounts, outbound_pending: 0 };
      case "calendar/read:listCalendars": return calendars;
      case "calendar/read:listEvents": return { rows: events, nextSince: 1, hasMore: false };
      default: throw new Error(`Unexpected query ${getFunctionName(ref)}`);
    }
  });
  const mutation = spyOn(ConvexHttpClient.prototype, "mutation").mockImplementation(async (ref, payload) => {
    if (getFunctionName(ref) !== "dispatch:dispatch") throw new Error("Unexpected mutation");
    const { action, args } = payload as any;
    dispatched.push({ action, args: args[0] });
    return action === "retryCalendarWrites" ? { retried: 0 } : { event_id: "demo-event" };
  });
  cleanup = () => {
    log.mockRestore();
    query.mockRestore();
    mutation.mockRestore();
    if (previousToken === undefined) delete process.env.WHISK_TOKEN;
    else process.env.WHISK_TOKEN = previousToken;
  };
});

afterEach(() => cleanup());

async function exec(args: string[]) {
  output.length = 0;
  const program = new Command().exitOverride();
  registerCalendar(program);
  await program.parseAsync(args, { from: "user" });
  return output.join("\n");
}

async function run(args: string[]) {
  return JSON.parse(await exec(args));
}

for (const verb of ["today", "week", "calendars"]) {
  test(`calendar ${verb} honors nested JSON and account flags`, async () => {
    const rows = await run(["cal", verb, "--json", "--account", "b@example.com"]);
    expect(rows).toHaveLength(1);
    expect(rows[0].account_id).toBe("b");
  });
  test(`calendar ${verb} inherits flags before the subcommand`, async () => {
    const rows = await run(["cal", "--json", "--account", "a@example.com", verb]);
    expect(rows).toHaveLength(1);
    expect(rows[0].account_id).toBe("a");
  });
}

test("default calendar timeline honors JSON", async () => {
  expect(await run(["cal", "--json"])).toHaveLength(2);
});

test("calendar create honors JSON without provider writes", async () => {
  expect(await run(["cal", "add", "Review", "--start", "tomorrow 9am", "--from", "a@example.com", "--json"])).toEqual({ event_id: "demo-event" });
});

test("calendar list covers a range and searches", async () => {
  expect(await run(["cal", "list", "--json", "--days", "3"])).toHaveLength(2);
  expect(await run(["cal", "list", "--json", "--from", "tomorrow", "--days", "2"])).toHaveLength(0);
  expect(await run(["cal", "list", "--json", "--search", "nothing like it"])).toHaveLength(0);
  expect(await run(["cal", "list", "--json", "--search", "REVIEW", "-a", "a@example.com"])).toHaveLength(1);
  await expect(run(["cal", "list", "--from", "2026-01-10", "--to", "2026-01-01"])).rejects.toThrow("range");
});

test("calendar show needs an unambiguous id", async () => {
  await expect(run(["cal", "show", "e-a", "--json"])).resolves.toMatchObject({ _id: "e-a" });
  expect(await exec(["cal", "show", "e-b"])).toContain("b@example.com");
});

test("calendar edit, rm and rsvp dispatch the event's account and calendar", async () => {
  events[0] = { ...events[0], google_id: "g-a", organizer: { email: "work", self: true }, attendees: [] } as any;
  await run(["cal", "edit", "g-a", "--title", "Retro", "--json"]);
  expect(dispatched.at(-1)).toEqual({
    action: "updateEvent",
    args: { account_id: "a", calendar_google_id: "work", google_id: "g-a", patch: { summary: "Retro" } },
  });
  await run(["cal", "rm", "g-a", "--json"]);
  expect(dispatched.at(-1)?.action).toBe("deleteEvent");
  events[0].attendees = [{ email: "ada@example.com" }] as any;
  await expect(run(["cal", "rm", "g-a"])).rejects.toThrow("--yes");
  events[1] = { ...events[1], organizer: { email: "x@example.com" }, attendees: [{ email: "b@example.com", self: true }] } as any;
  await expect(run(["cal", "edit", "e-b", "--title", "Mine now"])).rejects.toThrow("organizer");
  await run(["cal", "rsvp", "e-b", "maybe", "--json"]);
  expect(dispatched.at(-1)).toEqual({
    action: "rsvpEvent",
    args: { account_id: "b", calendar_google_id: "work", google_id: undefined, response: "tentative" },
  });
  await expect(run(["cal", "rsvp", "g-a", "yes"])).rejects.toThrow("not an invitation");
});

test("calendar free and retry", async () => {
  expect(Array.isArray(await run(["cal", "free", "tomorrow", "--json"]))).toBe(true);
  expect(await run(["cal", "retry", "--json"])).toHaveLength(2);
});

test("calendar add --repeat sends one rule and this computer's zone; rm --series asks for the series", async () => {
  await run(["cal", "add", "Sitter", "--start", "2027-01-04T08:00", "--duration", "4h", "--repeat", "weekly", "--on", "mo,we", "--count", "6", "--from", "a@example.com", "--json"]);
  expect(dispatched.at(-1)?.args).toMatchObject({
    summary: "Sitter",
    recurrence: ["RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=6"],
    time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
  await run(["cal", "add", "Once", "--start", "tomorrow 9am", "--from", "a@example.com", "--json"]);
  expect(dispatched.at(-1)?.args.recurrence).toBeUndefined();
  events[0] = { ...events[0], recurring_event_id: "series", organizer: { email: "work", self: true } } as any;
  await run(["cal", "rm", "e-a", "--series", "--json"]);
  expect(dispatched.at(-1)).toMatchObject({ action: "deleteEvent", args: { scope: "all" } });
  await run(["cal", "rm", "e-a", "--series", "following", "--json"]);
  expect(dispatched.at(-1)).toMatchObject({ action: "deleteEvent", args: { scope: "following" } });
  await run(["cal", "edit", "e-a", "--series", "all", "--title", "Renamed", "--json"]);
  expect(dispatched.at(-1)).toMatchObject({ action: "updateEvent", args: { scope: "all", patch: { summary: "Renamed" } } });
  expect(typeof dispatched.at(-1)?.args.client_id).toBe("string");
  await run(["cal", "edit", "e-a", "--series", "following", "--no-repeat", "--json"]);
  expect(dispatched.at(-1)).toMatchObject({ action: "updateEvent", args: { scope: "following", patch: { recurrence: null } } });
  await expect(run(["cal", "rm", "e-b", "--series"])).rejects.toThrow("does not repeat");
});
