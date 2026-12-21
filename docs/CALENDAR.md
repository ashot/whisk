# Calendar

Whisk Calendar opens as a vertical timeline. Calendars from every connected account appear together; the mail account selector does not narrow the timeline. Use the calendar menu to show or hide individual sources. Google’s selected state is the initial default, not a synchronization restriction.

## Everyday use

- Open **Calendar** in the rail, or press `g e` from mail.
- Weeks run Monday to Sunday. A line above each week's first day names it (**This week**, **Next week**, or its dates) and gives the time booked in its timed events across all seven days. When a month begins on a Monday, the month name and the week line share one heading.
- A strip under the toolbar shows two weeks at a glance, Monday to Sunday, starting with the week at the top of the timeline. Each day has its date and a small bar of when it is booked, split at noon and 5 PM into morning, afternoon and evening; every bar covers the same hours (6 AM to 10 PM, widened for earlier or later events) so days compare. A dot by the weekday means the day has an all-day event. Weekends are shaded, today is in the accent color, and a rule runs under the days the timeline is showing. Click a day, or move along the strip with the arrow keys and press Enter, to scroll the timeline to it; a day before the timeline's start moves the start there. The strip moves to a new pair of weeks only when the day at the top of the timeline leaves it.
- Saturdays and Sundays sit on a soft band across the timeline. Each day's date, weekday and busy total stay pinned at the top while you scroll through a long day.
- Two or more empty days in a row fold into one **Nothing scheduled** line. A fold stays inside its month and week and never mixes weekdays with a weekend, so an empty weekend gets its own band. Today never folds.
- An all-day event over several days shows **Day 2 of 3** with a small bar of its days and its date range. The first day is the full block; later days are a slimmer, lighter strip, and the last says so.
- Each day lists all-day events first, then its timed events along a thin spine. A small label marks where Morning (before noon), Afternoon (noon to 5 PM) and Evening (from 5 PM) begin, only when the day's events fall in more than one of them. Events before 6 AM sit under **Early morning** and from 10 PM under **Late night**, which are always labeled. An event continuing from the day before sits at the top, unlabeled.
- Events that run at the same time are bracketed together under **Overlap** with the shared time range. When one long block (a sitter, a workshop) covers the whole range, the events during it stand beside it on wide screens and sit inset below it on narrow ones. Declined events never count as overlaps.
- Free time between events shows as one short line with its length, from half an hour up. Time before the first event and after the last is not drawn; a day with no timed events keeps one free row. Past free time is not offered.
- Hover a free interval to create an event there. The same control appears on keyboard focus and stays visible on touch devices. **New event** works without hovering.
- Three densities sit in the toolbar. **Compact** puts each event on one line with a dot for its calendar and shows free time as thin rows; the dot is open for a reply needed, half filled for maybe, and faint for declined. **Comfortable** is the default. **Time scaled** makes every event and free stretch as tall as its length on an hour scale, with the hours marked down the spine and a faint rule across free time, so the shape of the day shows. Rows draw at least half an hour tall, and the free time after a shorter one gives the difference back. Free time longer than three hours draws as three, with a break on the spine where the middle is left out. Events that run at once stand side by side at their times; what happens during a long block sits beside it (on a phone, over it, inset), and a declined event during another sits beside it the same way. Clicking free time on the scale starts an event at the quarter hour under the pointer, shown as you hover; Enter starts it at the beginning of the stretch. While an event runs, an accent mark on the spine shows where now falls in it.
- `-` and `=` step between densities, as do Ctrl or Cmd with the mouse wheel and a trackpad pinch over the timeline; one pinch moves one level. The row at the top of the timeline stays in place when the density changes. The choice is saved as a preference and follows you to other devices.
- `n` creates, `t` returns to today, `[` and `]` change the starting day, and `j`/`k` move between events. Enter opens the focused event.
- The timeline covers recent days and the next two months. **Show two more weeks** extends the feed within that range.
- Timed events use the computer’s timezone. All-day dates retain their calendar dates across timezones; the editor’s last day is inclusive.
- Open an event for details, available join links, and invitation responses. Editing and deletion require organizer ownership and writable access.
- A repeating event shows its rule under its time ("Every week on Monday and Wednesday, until May 28, 2027"). The editor's **Repeat** field makes an event repeat or changes how: daily, every weekday, weekly on chosen days, monthly or yearly, every n of them, ending never, on a day, or after a number of times. Saving a change to a repeating event asks which events it covers: **This event**, **This and following events**, or **All events**; a new rule offers only the last two. Deleting asks the same, and a reply to a repeating invitation can answer this event or all of them. A series whose rule Google keeps in a form Whisk does not expand (the second Tuesday of each month, say) shows as **Repeats** and keeps its rule; its occurrences can still be moved, renamed or deleted together.
- Every change applies at once and works offline: it shows on the timeline immediately, queues for Google, and is marked pending until Google takes it. Pending and failed provider writes remain visible and retryable.
- Google Calendar access uses `calendar.events` and `calendar.calendarlist.readonly`. Existing Gmail accounts can reconnect from Calendar without replacing their mail connection.

## Meeting reminders

Settings → Calendar controls reminders, enabled five minutes before timed events by default. Upcoming events appear in a small in-app card, with Join only when a valid meeting URL exists.

Each meeting alerts in two stages (`shared/lib/meetingAlerts.ts`): "soon" as it enters the lead window, and "now" from 30 seconds before the start to two minutes after. The app checks every 15 seconds and on focus or visibility changes, so a laptop that wakes during a meeting's first two minutes still says it is starting. All-day, declined, cancelled, disconnected and hidden-calendar events stay quiet.

- **Desktop app**: both stages go to the shell's meeting card (`packages/desktop/main.js`, page `web/meeting-alert/`), a frameless window floating top right over every app, Space and full-screen window, with the meeting's sound. It stays until joined, opened or dismissed; "now" comes back after a dismissed "soon" unless the meeting was joined, and the Dock icon jumps once. A shell from before the card gets a plain system banner.
- **Browser**: a system notification when the tab is in the background, plus the in-app card, with the meeting's sound played by the page.
- **Phone**: the server pushes each meeting once as it enters the lead window (`convex/meetingPush.ts`, a one-minute cron), time sensitive so iOS lets it through a Focus, with `meeting-push.wav`. A tap joins the meeting when it has a link. Claims in `meeting_pushes` keep it to one push per meeting across ticks and calendars.

The three sounds are synthesized by `scripts/sounds.py` into `packages/shared/assets/sounds/`; rerun it to retune them.

Alerts follow the shared notification master switch, account switches, quiet hours (on the phone's clock for pushes), pause, sound and privacy settings. Mail-only category and VIP rules do not filter meetings. Permission is requested only through an explicit settings button. Event occurrence keys suppress repeat banners and copied invitations across accounts; browser Web Locks serialize claims across tabs and local storage preserves them across reloads. A rescheduled start is a new occurrence. If storage or system notifications are unavailable, the in-app card remains available.

## Terminal

```sh
whisk cal
whisk cal today --account work
whisk cal week --json
whisk cal list --from fri --days 3 --search standup
whisk cal list --from 2026-10-01 --to 2026-10-31
whisk cal show <event-id>
whisk cal free tomorrow
whisk cal calendars
whisk cal add "Focus time" --start "tomorrow 9am" --duration 2h --from me@example.com
whisk cal add "Away" --start 2026-10-01 --end 2026-10-03 --all-day --calendar Personal
whisk cal add "Sitter" --start "mon 8am" --duration 4h --repeat weekly --on mo,we,fr --until 2027-05-29
whisk cal add "Rent due" --start 2027-01-01 --all-day --repeat monthly
whisk cal edit <event-id> --start "wed 3pm" --add-guests bo@example.com
whisk cal edit <event-id> --location "" --notes "Agenda attached"
whisk cal rsvp <event-id> maybe
whisk cal rm <event-id> --yes
whisk cal rm <event-id> --series
whisk cal retry
```

Reads include all readable synced calendars in the selected account scope, independent of the web view’s hidden-source preferences. `week` means today plus the next six days. `--from` is required when multiple accounts are connected. Creation defaults to the account’s writable primary calendar, otherwise an unambiguous writable calendar; `--calendar` accepts its exact name or id. `--guests` sends invitations on real accounts. All-day CLI ends are **exclusive**: the example covers October 1 and 2. ISO timestamps can specify offsets; local timestamps reject nonexistent spring-forward times.

Event ids are the Google ids the timeline prints; the local `_id` also works. When the same invitation exists in two connected accounts the id matches both, and `--account` picks one. `list` defaults to the next 14 days and covers at most 120; only the mirrored horizon (below) has events. `free` reports open time between 9:00 and 18:00 across every calendar, ignoring all-day and declined events.

`edit` and `rm` follow the app's rule: only the organizer, on a writable calendar. On a repeating event they change that one occurrence; `--series following` changes it and every later one, and `--series all` the whole series (`rm --series` alone means all). `edit` takes the same repeat flags as `add` to make an event repeat or change its rule (a series needs `--series`), and `--no-repeat` with `--series` stops it repeating. `rsvp --series all` answers every occurrence of an invitation. `edit` sends only the fields given; moving `--start` keeps the length unless `--end` or `--duration` is given. Switching between `--all-day` and `--timed` needs a new `--start`. `--guests` replaces the list; `--add-guests` and `--remove-guests` adjust it. `rm` needs `--yes` when guests would get a cancellation. `rsvp` takes yes, maybe or no and only applies to invitations. Deleting and answering invitations are refused for connected-app logins; they stay the person's own. `retry` resends calendar writes that failed, and `show` reports a pending or failed write on the event.

### Repeating events

`--repeat` is daily, weekdays, weekly, monthly or yearly; `--every n` spaces it out, `--on mo,we,fr` picks weekly days (the start must be one of them), and `--until <day>` (inclusive) or `--count <n>` ends it; with neither it runs on. `--rrule` takes a raw rule instead. Timed series repeat in this computer's time zone, so 8 AM stays 8 AM across daylight saving. A monthly series on the 31st skips shorter months, as Google does.

The backend accepts one RRULE with FREQ, INTERVAL, COUNT, UNTIL and weekly BYDAY, and refuses anything else rather than guess (`shared/lib/recurrence.ts`, shared with the app so both expand a series the same way). It writes each occurrence in the mirrored window as its own row under the id Google gives that occurrence (`<series id>_<UTC start>`, or `_<date>` all-day), so the series is on every timeline before Google answers and sync later updates those rows in place; a full sync drops any row Google does not return. The series itself is kept as a row only to carry its create or delete to Google, and reads as deleted to every reader and to meeting alerts. Deleting a series made in Google writes such a row as the target.

## Backend boundaries

The provider mirror rolls from 14 days ago through 62 days ahead. Full reconciliation refreshes that horizon daily; incremental pages retain the same expansion/deletion parameters and recover expired Google cursors with a complete reconciliation. Events and calendar lists are paginated without silently treating truncation as success.

Provider writes use deterministic event ids, retry recovery, ordered claims and stale-completion fences. Guest edits preserve remote RSVP metadata and room/resource bookings; self RSVP only patches the self attendee. Calendar failures do not block mail writes. Demo accounts use the same dispatch/read flows without sending invitations or modifying Google.

## Reliability details

Large timelines keep all loaded delta pages subscribed, not only the initial page. Editing a title or note sends only that change and preserves exact provider timestamps, including seconds and repeated daylight-saving hours. A timed-out creation retains its retry identity; retrying with different details is rejected with recovery instructions rather than silently accepting the earlier version.

When a local write temporarily protects an event from provider updates, a fenced event-level catch-up reads it again after the write settles. This also catches organizer reschedules that arrived during an RSVP. Catch-up backs off on provider failure and does not replace newer local writes. Native conference links remain authoritative; links extracted from location or notes are recomputed when that text changes.

### Changing a series

Sync reads each series' own event (its RRULE and first occurrence) and stamps it on the occurrences as `series`, so the app can describe the rule and redraw the series locally. A full pass reads every series it sees; an incremental pass reads the ones whose occurrences changed.

An edit of **all events** or **this and following** is planned by `shared/lib/seriesPlan.ts`, which the app's store and `calendar/write.ts` both run on the occurrences they hold: text changes patch rows in place; a new time or rule re-expands the series under the ids Google will give each occurrence, and new rows carry `<client id>_<date>` so the app's optimistic row and the server's are the same row. A new time moves every occurrence the same number of calendar days to the new time of day (a weekly rule's days move with it), keeping wall time across daylight saving. **This and following** ends the old series just before the occurrence (its RRULE gets an UNTIL in place of any COUNT) and starts a new series there under an id fixed by the write, with any COUNT reduced by the occurrences already past; from the first occurrence it is the whole series. Stopping a series turns it into one event at its first time (all) or ends it there and keeps this occurrence as a one-off (following).

The queued write (`series_patch`, `series_split`, `series_truncate`, or an RSVP on the series id) is worked out again at send time against Google's current copy of the series, so a series changed in Google meanwhile is changed from where it is. A split inserts the new series before ending the old one, so a retry after either step finds it done. After each series write the outbound step lists the series' instances and replaces the local occurrences with Google's.