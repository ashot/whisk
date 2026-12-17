// A realistic family-and-work month for the calendar preview, placed
// relative to the given clock so today always has something happening.
import {
  addCalendarDays,
  calendarKey,
  localDayKey,
  localDayStart,
  utcDayStamp,
} from "@mail/shared/src/lib/calendar";
import type { Calendar, CalendarEvent } from "@mail/shared/src/lib/calendarTypes";
import type { Account } from "@mail/shared/src/store/types";

type Spec = {
  day: number;
  at?: string;
  minutes?: number;
  allDay?: number;
  title: string;
  cal: "personal" | "holidays" | "family" | "work" | "kids";
  where?: string;
  response?: CalendarEvent["my_response"];
  join?: string;
  pending?: boolean;
  failed?: boolean;
  guests?: number;
};

const SPECS: Spec[] = [
  { day: -2, at: "09:00", minutes: 60, title: "Pediatrician: Aurora checkup", cal: "personal", where: "Park Slope Pediatrics, 348 9th St" },
  { day: -2, at: "13:00", minutes: 30, title: "Weekly planning", cal: "work", join: "https://meet.google.com/abc-defg-hij", guests: 6 },
  { day: -1, at: "10:00", minutes: 240, title: "Aurora: Reina at home (sitter)", cal: "personal", where: "495 13th St Fl 2, Brooklyn (home)" },
  { day: -1, at: "19:30", minutes: 120, title: "Dinner at Olmsted", cal: "personal", where: "659 Vanderbilt Ave, Brooklyn" },

  { day: 0, allDay: 1, title: "Aram Sarvazyan bday", cal: "family" },
  { day: 0, at: "07:15", minutes: 30, title: "Morning run", cal: "personal", where: "Prospect Park loop" },
  { day: 0, at: "08:00", minutes: 60, title: "Amazon Fresh delivery (doorstep)", cal: "personal", where: "495 13th St Fl 2, Brooklyn, NY 11215" },
  { day: 0, at: "10:00", minutes: 240, title: "Aurora: Reina at home (sitter)", cal: "personal", where: "495 13th St Fl 2, Brooklyn (home)" },
  { day: 0, at: "11:00", minutes: 45, title: "Design review: calendar", cal: "work", join: "https://meet.google.com/xyz-abcd-efg", guests: 4 },
  { day: 0, at: "13:00", minutes: 30, title: "Eng/Product Sync", cal: "work", response: "tentative", join: "https://meet.google.com/ppp-qqqq-rrr", guests: 9 },
  { day: 0, at: "14:45", minutes: 15, title: "Nanny call: Mika Malka", cal: "personal" },
  { day: 0, at: "15:30", minutes: 90, title: "Aurora: Brooklyn Forest (nature school)", cal: "kids", where: "Brooklyn Forest, Prospect Park" },
  { day: 0, at: "16:00", minutes: 30, title: "Optional: all-hands Q&A", cal: "work", response: "declined", guests: 40 },
  { day: 0, at: "18:30", minutes: 60, title: "Family dinner", cal: "family", where: "Home" },
  { day: 0, at: "21:00", minutes: 45, title: "Call with Mom", cal: "family" },

  { day: 1, allDay: 1, title: "Andriana Oridoroha bday, 1994", cal: "family" },
  { day: 1, at: "13:00", minutes: 30, title: "Revenue Sync", cal: "work", response: "needsAction", join: "https://zoom.us/j/123456789", guests: 5 },
  { day: 1, at: "14:30", minutes: 50, title: "Therapy: Barbara Kevorkian (initial session)", cal: "personal", where: "448 7th Ave, Suite 1, Brooklyn, NY 11215" },
  { day: 1, at: "15:00", minutes: 30, title: "Aurora piano lesson (Musication, trial 3 of 4)", cal: "kids", where: "495 13th St Fl 2, Brooklyn, NY 11215 (at home)" },
  { day: 1, at: "15:45", minutes: 45, title: "Aurora: soccer (KidsUnited)", cal: "kids", where: "KidsUnited Park Slope, 555 4th Ave, Brooklyn, NY 11215" },
  { day: 1, at: "16:45", minutes: 15, title: "Nanny call: Mariah C.", cal: "personal" },
  { day: 1, at: "17:15", minutes: 15, title: "Nanny call: Shelly (Adana) Shepard", cal: "personal" },
  { day: 1, at: "20:00", minutes: 90, title: "Book club", cal: "personal", where: "Community Bookstore, 143 7th Ave", pending: true },

  { day: 2, at: "06:30", minutes: 60, title: "Flight prep: pack", cal: "personal" },
  { day: 2, at: "09:30", minutes: 25, title: "Standup", cal: "work", join: "https://meet.google.com/std-upup-abc", guests: 7 },
  { day: 2, at: "12:00", minutes: 60, title: "Lunch with Theo", cal: "work", where: "Café Regular, 318 11th St" },
  { day: 2, at: "14:00", minutes: 120, title: "Focus: Q1 roadmap", cal: "work", failed: true },

  { day: 3, at: "09:30", minutes: 25, title: "Standup", cal: "work", join: "https://meet.google.com/std-upup-abc", guests: 7 },
  { day: 3, at: "17:00", minutes: 60, title: "Aurora: holiday concert", cal: "kids", where: "PS 321, 180 7th Ave" },
  { day: 3, at: "22:30", minutes: 30, title: "Sync with Tokyo team", cal: "work", join: "https://meet.google.com/tky-osyn-abc", guests: 3 },

  { day: 4, allDay: 3, title: "Trip to Vermont", cal: "family", where: "Stowe, VT" },
  { day: 4, at: "08:00", minutes: 300, title: "Drive to Stowe", cal: "family" },
  { day: 5, at: "05:45", minutes: 75, title: "Early tracks: first chair", cal: "family", where: "Stowe Mountain Resort" },
  { day: 5, at: "10:00", minutes: 180, title: "Ski lesson: Aurora", cal: "kids", where: "Stowe Mountain Resort" },
  { day: 6, at: "15:00", minutes: 300, title: "Drive home", cal: "family" },

  { day: 8, allDay: 1, title: "Christmas Eve", cal: "holidays" },
  { day: 9, allDay: 1, title: "Christmas Day", cal: "holidays" },
  { day: 9, at: "11:00", minutes: 240, title: "Christmas lunch at Grandma's", cal: "family", where: "212 Garfield Pl, Brooklyn" },
  { day: 15, allDay: 1, title: "New Year's Eve", cal: "holidays" },
  { day: 15, at: "20:00", minutes: 300, title: "NYE party", cal: "personal", where: "Rooftop, 85 Broad St" },
  { day: 16, allDay: 1, title: "New Year's Day", cal: "holidays" },
  { day: 19, at: "09:00", minutes: 60, title: "Back to school drop-off", cal: "kids" },
  { day: 19, at: "10:00", minutes: 60, title: "Kickoff: 2027 planning", cal: "work", join: "https://meet.google.com/kik-offf-abc", guests: 12 },
];

const ACCOUNTS: Record<string, Account> = {
  personal: { _id: "acct-personal", email: "ashot@gmail.com", name: "Ashot", provider: "gmail", sync_status: "idle", calendar_enabled: true, updated_at: 1 },
  work: { _id: "acct-work", email: "ashot@union.app", name: "Ashot", provider: "gmail", sync_status: "idle", calendar_enabled: true, updated_at: 1 },
};

const CALENDARS: Array<Calendar & { key: Spec["cal"] | "extra"; hidden?: boolean }> = [
  { key: "personal", _id: "cal-personal", account_id: "acct-personal", google_id: "ashot@gmail.com", summary: "Personal", color: "#3f9b2f", primary: true, access_role: "owner", updated_at: 1 },
  { key: "holidays", _id: "cal-holidays", account_id: "acct-personal", google_id: "en.usa#holiday", summary: "Holidays in United States", color: "#16a765", access_role: "reader", updated_at: 1 },
  { key: "family", _id: "cal-family", account_id: "acct-personal", google_id: "family-group", summary: "Petrosians & Sarvazyans", color: "#a0a0a0", access_role: "writer", updated_at: 1 },
  { key: "kids", _id: "cal-kids", account_id: "acct-personal", google_id: "aurora-kids", summary: "Aurora", color: "#e08a2c", access_role: "owner", updated_at: 1 },
  { key: "work", _id: "cal-work", account_id: "acct-work", google_id: "ashot@union.app", summary: "ashot@union.app", color: "#7fcde0", primary: true, access_role: "owner", updated_at: 1 },
  { key: "extra", _id: "cal-birthdays", account_id: "acct-personal", google_id: "birthdays", summary: "Birthdays", color: "#8e63ce", access_role: "reader", updated_at: 1, hidden: true },
  { key: "extra", _id: "cal-oncall", account_id: "acct-work", google_id: "oncall", summary: "On-call rotation", color: "#d06b64", access_role: "reader", updated_at: 1, hidden: true },
];

export function calendarFixture(now: number, options: { empty?: boolean } = {}) {
  const today = localDayKey(now);
  const calendars = CALENDARS.map(({ key: _key, hidden: _hidden, ...row }) => row);
  const byKey = Object.fromEntries(CALENDARS.map((row) => [row.key, row]));
  const events: CalendarEvent[] = options.empty
    ? []
    : SPECS.map((spec, index) => {
        const calendar = byKey[spec.cal];
        const day = addCalendarDays(today, spec.day);
        let start: number;
        let end: number;
        if (spec.allDay) {
          start = utcDayStamp(day);
          end = utcDayStamp(addCalendarDays(day, spec.allDay));
        } else {
          const [h, m] = spec.at!.split(":").map(Number);
          start = localDayStart(day) + (h * 60 + m) * 60_000;
          end = start + spec.minutes! * 60_000;
        }
        const invited = !!spec.response || !!spec.guests;
        return {
          _id: `preview-${index}`,
          account_id: calendar.account_id,
          calendar_google_id: calendar.google_id,
          google_id: `preview-${index}`,
          summary: spec.title,
          location: spec.where,
          start,
          end,
          all_day: !!spec.allDay,
          status: "confirmed",
          conference_url: spec.join,
          native_conference_url: spec.join,
          attendees: invited
            ? Array.from({ length: spec.guests ?? 2 }, (_, i) => ({
                email: i ? `guest${i}@union.app` : ACCOUNTS.work.email,
                name: i ? `Guest ${i}` : "Ashot",
                self: !i,
                response_status: i ? "accepted" : spec.response ?? "accepted",
              }))
            : [],
          my_response: invited ? spec.response ?? "accepted" : undefined,
          organizer: { email: invited ? "theo@union.app" : calendar.google_id, self: !invited },
          pending_outbound: spec.pending ? "update" : undefined,
          write_error: spec.failed ? "Google refused the change" : undefined,
          updated_at: 1,
        } as CalendarEvent;
      });
  return {
    accounts: Object.fromEntries(Object.values(ACCOUNTS).map((row) => [row._id, row])),
    calendars,
    events,
    hidden: CALENDARS.filter((row) => row.hidden).map((row) => calendarKey(row.account_id, row.google_id)),
  };
}
