import { beforeEach, expect, test } from "bun:test";
import { mailStore } from "@mail/shared/src/store/mailStore";
import { calendarPrefsOf } from "@mail/shared/src/lib/calendar";
import type { Calendar } from "@mail/shared/src/lib/calendarTypes";
import { revealCalendar } from "./EventFormLanding";

const base: Calendar = {
  _id: "cal-p",
  account_id: "a",
  google_id: "primary",
  summary: "Me",
  access_role: "owner",
  primary: true,
  updated_at: 1,
};
const work: Calendar = { ...base, _id: "cal-w", google_id: "work", summary: "Work", primary: false };

beforeEach(() =>
  mailStore.setState({ calendars: {}, events: {}, clientState: {}, pending: {}, toasts: [], accounts: {} } as any),
);

const hidden = () => calendarPrefsOf(mailStore.getState().clientState).hiddenCalendars;

test("a create on a hidden calendar leaves that calendar shown", () => {
  const s = mailStore.getState();
  s.syncTable("calendars", [base, work]);
  s.setHiddenCalendars(["a:primary"]);
  s.createEvent({
    client_id: "qa-1",
    account_id: "a",
    calendar_google_id: "primary",
    summary: "Whisk QA",
    start: 10_000,
    end: 20_000,
    all_day: false,
    location: "",
    description: "",
    attendees: [],
  });
  revealCalendar("a", "primary");
  expect(hidden()).toEqual([]);
  expect(mailStore.getState().events["qa-1"]).toBeDefined();
});

test("a shown calendar's preference is left alone", () => {
  const s = mailStore.getState();
  s.syncTable("calendars", [base, work]);
  s.setHiddenCalendars(["a:work"]);
  const before = mailStore.getState().clientState;
  revealCalendar("a", "primary");
  expect(mailStore.getState().clientState).toBe(before);
  expect(hidden()).toEqual(["a:work"]);
});
