// Dev only (served by Vite, not part of the build): the real Calendar view
// over a seeded local store, with no backend. Lets anyone see and screenshot
// the timeline offline. Query options:
//   ?theme=dark       dark palette
//   ?empty=1          no events at all
//   ?sync=1           one account's calendar sync failing
//   ?now=2026-12-16T11:30  pin the clock (local time)
import React from "react";
import { createRoot } from "react-dom/client";
import "../design/base";
import "../design/app.css";
import { Calendar } from "../components/Calendar";
import { mailStore } from "../store/mailStore";
import { calendarFixture } from "./calendarFixture";

const params = new URLSearchParams(location.search);
const pinned = params.get("now");
if (pinned) {
  const offset = new Date(pinned).getTime() - Date.now();
  const RealDate = Date;
  const shifted = class extends RealDate {
    constructor(...args: unknown[]) {
      if (!args.length) super(RealDate.now() + offset);
      else super(...(args as [number]));
    }
    static now() {
      return RealDate.now() + offset;
    }
  };
  (globalThis as any).Date = shifted;
}
if (params.get("theme")) document.documentElement.dataset.theme = params.get("theme")!;

const fixture = calendarFixture(Date.now(), { empty: params.get("empty") === "1" });
const state = mailStore.getState();
mailStore.setState({
  // ?sync=1 shows the toolbar's sync trouble: the work account can't reach Google.
  accounts: params.get("sync") === "1"
    ? {
        ...fixture.accounts,
        "acct-work": {
          ...fixture.accounts["acct-work"],
          calendar_error: "Google Calendar request failed (503)",
        },
      }
    : fixture.accounts,
});
state.syncTable("calendars", fixture.calendars);
state.syncTable("events", fixture.events);
state.setCalendarState({ calendarReady: true, calendarSyncError: null });
if (fixture.hidden.length) state.setHiddenCalendars(fixture.hidden);
(window as any).__whisk = { mailStore };

createRoot(document.getElementById("root")!).render(
  <div className="app" style={{ height: "100vh", display: "flex" }}>
    <main style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
      <Calendar />
    </main>
  </div>,
);
