# Calendar on the phone

Every calendar screen reads the local store and writes through store actions.
Nothing here calls Convex. Rows render from the cache at launch, offline
included; `calendarReady` only says the first live sync landed.

## Reading

Hooks in `primitives.tsx`:

- `useCalendarView(): CalendarView` gives `{ preferences, calendars, visible, writable, byKey, events }`. `events` holds the live events on visible calendars, without linked copies, sorted by start.
- `useCalendarSync(): { ready, error }`. Show cached rows either way. When `error` is set, show it as a quiet one-line status.
- `useEventWriteState(event)` returns `"pending" | "error" | null`.
- `useNow(everyMs = 30_000)` returns the current time and re-renders on that interval.

Pure selectors in `@mail/shared/src/lib/calendarLayout`:

| Selector | Gives |
| --- | --- |
| `calendarView({ accounts, calendars, events, clientState })` | what the hook wraps |
| `eventCalendar(view, event)` | the event's `Calendar` (for color, `writableCalendar`, `editableEvent`) |
| `findEvent(events, id)` | the event by row id or by its create `client_id`. Route by either, because a new event's id changes when the server row arrives. |
| `agendaDays(events, fromDay, count)` | `[{ day, events }]` |
| `eventsByDay(events, days)` | `Record<day, CalendarEvent[]>`, all-day first, multi-day on each day |
| `weekDays(day, weekStartsOn = 0)` / `monthGrid("YYYY-MM", weekStartsOn)` / `dayRange(from, to)` | day keys |
| `dayLayout(events, day, minMinutes = 20)` | `{ allDay, timed: TimelineItem[] }`. Each item has `startMinute`/`endMinute` (wall-clock minutes 0 to 1440), `column`, `columns`, `span`, `continuesBefore`/`continuesAfter`. |
| `minuteOfDay(stamp, day)` | for the now line |
| `nextMeeting(events, now, horizonMs = 24h)` | `{ event, live } \| null` |
| `eventWriteState(event, pending)` / `isLocalEvent(event)` / `eventDay(event)` | write state, unsaved create, the day to navigate to |

`@mail/shared/src/lib/calendar` also has `localDayKey`, `addCalendarDays`, `localDayStart`, `eventsForDay`, `editableEvent`, `writableCalendar`, `defaultEventTime(day, events)`, `eventRelative`, `eventDuration`, `locationLabel`, `meetingProvider`, `safeCalendarUrl`, `calendarKey`, `calendarErrorMessage`. `meetingPreferences(prefs)` lives in `lib/meetingAlerts`.

The composer form logic is in `@mail/shared/src/lib/calendarForm`. Web uses the same functions.

- `eventFormValues(start, end, event?, writableCalendars)` gives the `EventFormState`: `{ title, calendar, allDay, startDay, endDay, startTime "HH:MM", endTime, guests "a@x, b@y", location, notes }`.
- `eventFormSubmission(form, initial, writableCalendars, event?)` gives `{ ok: true, payload, patch } | { ok: false, error }`.
- `moveFormStart(form, { startDay, startTime })` keeps the event's length when the start moves.
- `formLength(form)` returns the length, and `calendarFormSchedule` returns the start, end and all-day values.

## Writing (store actions, `mailStore.getState()`)

Each action changes the row at once, then queues for the server through the durable outbox. It also posts its own toast ("Event queued for Google Calendar", or "Event saved" on a demo account), so screens don't add one. A refused write comes back as `write_error` on the row and as an error toast.

```ts
type EventTarget = { account_id; calendar_google_id; google_id }   // google_id may be "local-event-<client_id>"
createEvent({ ...payload, client_id })     // payload from eventFormSubmission; client_id = newEventClientId(), minted once per draft
updateEvent({ ...target, patch })          // patch from eventFormSubmission (only changed fields); skip when empty
deleteEvent(target)
rsvpEvent({ ...target, response: "accepted" | "tentative" | "declined" })
retryEvent(event._id)                       // the "Try again" button on any failed event
discardEvent(event._id)                     // drop an unsaved create (isLocalEvent && write_error)
retryCalendarWrites({ account_id })         // account-level retry (account.calendar_error)
toggleCalendar(calendarKey(account_id, google_id)) / setCalendarHidden(key, hidden)
setMeetingAlerts({ enabled?, minutesBefore? })   // 1 to 60, default 5
```

`newEventClientId` and the `EventTarget`, `EventPatch` and `CreateEventPayload` types export from `@mail/shared/src/store/mailStore`. Use `event.google_id` in the target as it is; the store and server both resolve a local id.

Permissions come from `editableEvent(event, calendar)` (organizer on a writable calendar, not a repeating occurrence) and from RSVP being possible: `writableCalendar(calendar) && !event.organizer?.self && event.attendees.some(a => a.self && !a.organizer)`.

## Look (`primitives.tsx`)

- `calendarColor(calendar, t)` and `calendarTint(color, t, alpha)`
- `<CalendarDot color size hollow />`. Use `hollow` for `isTentative(event)`.
- `<SectionHeader title detail accent />`: a mono uppercase label. `accent` marks today.
- `<WriteStateBadge state />` shows "Saving…" or "Not saved".
- `formatTime`, `formatTimeRange(event, day?)`, `formatDayTitle(day, long?)`, `formatMonthTitle`, `formatHour`

Fonts and colors come from `lib/theme.ts` through `useTheme()`. All-day events use the UTC date (`eventDay`), and timed events use local time.

## Views (`app/calendar.tsx`)

- `/calendar?day=YYYY-MM-DD` opens on that day. The mode (List, Day, Month) is the synced pref `clientState.calendar.mobileView`.
- `AgendaList` (list from 13 days back to 60 ahead, empty runs folded by `agenda.ts`), `DayTimeline` (24 h grid from `dayLayout`, tap empty time for `/event/edit?day=&start=`), `MonthGrid`, `WeekStrip`, `CalendarFilter` (page sheet of visible calendars per account).
- `EventRow` is the one list row (time, color bar, title, tags, write state, Join). `eventAccessibilityLabel(event, day, calendar)` is the label QA taps by.
- `SwipePager` pages days, weeks and months with a horizontal pan that leaves vertical scrolls alone.
- `timeline.ts` holds the day timeline's geometry (where a day opens, block heights, tap slop), tested in `timeline.test.ts`. `horizon.ts` words the note under a month past the synced window.
- `TapPressable` is a Pressable that cancels once the finger travels over 10pt; use it for full-width rows no scroll view claims a sideways drag from.
- Sync trouble comes from the shared `calendarTrouble`: a calendar that can't sync says "isn't syncing", a refused change says "A change didn't reach Google Calendar" and links to the event.
- `inkOn(color)` in `primitives.tsx` picks text that reads on a calendar color.

## Who owns what

- **Calendar views**: `app/calendar.tsx` and `components/calendar/*`, except `EventForm*`, `EventDetail*` and `pickers/`. Covers the agenda, day timeline, week strip, month grid, today and the now line, the all-day row, overlap layout, colors, hidden calendars, pending and error markers, refresh, and empty and loading states.
- **Event detail**: `app/event/[id].tsx` and `components/calendar/EventDetail*`. Covers the title, time, recurrence note, location (Maps), join, attendees, organizer, notes, RSVP, edit and delete, the related thread, pending and error with retry, and share. Its pure logic is in `@mail/shared/src/lib/eventDetail` (tested): `canRespondToEvent`, `guestReplies`/`guestRepliesLine`, `sortedGuests`, `eventThread` (the invitation email in the same mailbox), and `notesBlocks`/`notesPlainText` (notes as safe styled runs, with links, addresses and phone numbers linked).
- **Event composer**: `app/event/edit.tsx` (new and edit) and `components/calendar/EventForm*` and `components/calendar/pickers/*`. Date and time pickers are pure JS, with no native modules. Covers duration presets, the writable calendar picker, guests (`components/AddressField.tsx`), validation, the unsaved-changes guard and the keyboard.
- **Integration**: the inbox entry and next meeting (`app/index.tsx`, `AccountMenu`), `app/_layout.tsx` routes, `lib/push.ts` deep links to `/event/<id>`, and the calendar section in `app/settings.tsx` (visible calendars per account, meeting alerts and lead time).
  Open screens through `lib/openEvent.ts`: `openEventScreen(id)` (also sets `calendarOpenId`) and `openCalendarScreen(day?)`. Deep links `tersemail://calendar?day=YYYY-MM-DD` and `tersemail://event/<id>` open over the inbox (`unstable_settings.initialRouteName`). A meeting push tap opens `/event/<event_id>` and, when it carries a link, joins the call.
- **Foundation** (shared store, selectors, sync): `lib/sync.tsx`, `packages/shared`, and this file plus `primitives.tsx`. Add to `primitives.tsx` instead of copying a helper into a screen.
