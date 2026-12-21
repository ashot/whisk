import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  addCalendarDays,
  calendarKey,
  defaultEventTime,
  localDayKey,
  utcDayStamp,
} from "@mail/shared/src/lib/calendar";
import type {
  CalendarEvent,
  CalendarEventInput,
  CalendarZoom,
} from "@mail/shared/src/lib/calendarTypes";
import { calendarZoom } from "@mail/shared/src/store/selectors";
import {
  calendarView,
  eventCalendar,
  eventDay,
  sharedCalendarNames,
  weekDays,
} from "@mail/shared/src/lib/calendarLayout";
import {
  agendaTimeline,
  overviewStrip,
  WEEK_STARTS_ON,
} from "@mail/shared/src/lib/calendarTimeline";
import { mailStore, useTracked } from "../store/mailStore";
import { openGmailAuth } from "../sync/ConvexSync";
import { EventComposer } from "./EventComposer";
import { EventDetail } from "./EventDetail";
import { CalendarHeader } from "./calendar/CalendarHeader";
import { CalendarToolbar } from "./calendar/CalendarToolbar";
import { showAllCalendars } from "./calendar/CalendarSources";
import { CalendarBlock, type DayContext } from "./calendar/CalendarDay";
import { CalendarOverview } from "./calendar/CalendarOverview";
import { CalendarQuickAdd } from "./calendar/CalendarQuickAdd";
import { stepZoom } from "./calendar/CalendarZoom";
import "../design/calendar.css";
import "../design/calendarTimeline.css";

type Draft = { start: number; end: number; event?: CalendarEvent };

/** Days a page of the timeline adds. */
const PAGE = 14;

/** Days the overview strip shows: two whole weeks. */
const OVERVIEW_DAYS = 14;

const weekOf = (day: string) => weekDays(day, WEEK_STARTS_ON)[0];

/** Days between two day keys (b after a is positive). */
const daysBetween = (a: string, b: string) =>
  Math.round((utcDayStamp(b) - utcDayStamp(a)) / 86_400_000);

export function Calendar(): React.ReactElement {
  const state = useTracked([
    (s) => s.accounts,
    (s) => s.calendars,
    (s) => s.events,
    (s) => s.clientState,
    (s) => s.calendarOpenId,
    (s) => s.calendarReady,
    (s) => s.calendarSyncError,
    (s) => s.pending,
  ]);
  const [now, setNow] = useState(Date.now);
  const today = localDayKey(now);
  const previousToday = useRef(today);
  const [anchor, setAnchor] = useState(today);
  const [count, setCount] = useState(PAGE);
  const [draft, setDraft] = useState<Draft | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const newButton = useRef<HTMLButtonElement>(null);
  const feed = useRef<HTMLDivElement>(null);
  const zoom = calendarZoom(state);
  // What sits at the top of the feed before a zoom change or a clock tick,
  // put back after either re-lays the rows out.
  const keepAnchor = useRef<ScrollAnchor | null>(null);
  const changeZoom = (next: CalendarZoom) => {
    if (next === zoom) return;
    keepAnchor.current = scrollAnchor(feed.current, ZOOM_ROWS);
    mailStore.getState().setCalendarZoom(next);
  };
  const minimum = addCalendarDays(today, -13);
  const maximum = addCalendarDays(today, 60);
  const view = useMemo(
    () =>
      calendarView({
        accounts: state.accounts,
        calendars: state.calendars,
        events: state.events,
        clientState: state.clientState,
      }),
    [state.accounts, state.calendars, state.events, state.clientState],
  );
  const { preferences, calendars, visible, writable, events: shownEvents } = view;
  const accounts = Object.values(state.accounts);
  const canCreate = writable.length > 0;
  const sharedNames = useMemo(() => sharedCalendarNames(visible), [visible]);
  const { days, blocks } = useMemo(
    () =>
      agendaTimeline(shownEvents, {
        from: anchor,
        count,
        max: maximum,
        today,
        now,
        canCreate,
      }),
    [shownEvents, anchor, count, maximum, today, now, canCreate],
  );
  // The strip shows the two weeks from the week at the top of the feed, and
  // moves only once that day leaves it, so picking a day in its second week
  // does not slide it out from under the pointer.
  const [inView, setInView] = useState<DayRange | null>(null);
  const [stripStart, setStripStart] = useState(() => weekOf(today));
  const top = inView?.first ?? anchor;
  const stripEnd = addCalendarDays(stripStart, OVERVIEW_DAYS - 1);
  useEffect(() => {
    if (top < stripStart || top > stripEnd) setStripStart(weekOf(top));
  }, [top, stripStart, stripEnd]);
  const strip = useMemo(
    () => overviewStrip(shownEvents, { start: stripStart, count: OVERVIEW_DAYS, today }),
    [shownEvents, stripStart, today],
  );
  const pendingDay = useRef<string | null>(null);
  const measureRef = useRef<() => void>(() => {});
  const selected = state.calendarOpenId
    ? state.events[state.calendarOpenId]
    : undefined;
  const selectedCalendar = selected ? eventCalendar(view, selected) : undefined;
  const rememberFocus = () => {
    returnFocus.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
  };
  const restoreFocus = () =>
    requestAnimationFrame(() =>
      (returnFocus.current?.isConnected ? returnFocus.current : newButton.current)?.focus(),
    );
  const closeDetail = () => {
    mailStore.getState().setCalendarState({ calendarOpenId: null });
    restoreFocus();
  };
  const closeDraft = () => {
    setDraft(null);
    restoreFocus();
  };
  const navigate = (day: string) => {
    if (day < minimum || day > maximum) return;
    setAnchor(day);
    setCount(PAGE);
    feed.current?.scrollTo({ top: 0 });
  };
  // A day picked in the strip: scroll to it when the feed holds it, load
  // more weeks when it lies past the end, start the feed there when it lies
  // before the start.
  const pickDay = (day: string) => {
    if (day < minimum || day > maximum) return;
    if (day < anchor) {
      navigate(day);
      return;
    }
    if (day > days.at(-1)!) {
      pendingDay.current = day;
      setCount(Math.ceil((daysBetween(anchor, day) + 1) / PAGE) * PAGE);
      return;
    }
    scrollToDay(feed.current, day);
  };
  const create = (day = anchor, slot?: { start: number; end: number }, exact = false) => {
    if (!canCreate) return;
    rememberFocus();
    setDraft(
      slot
        ? { start: slot.start, end: exact ? slot.end : Math.min(slot.end, slot.start + 30 * 60000) }
        : defaultEventTime(day, shownEvents, Date.now()),
    );
  };
  const open = (event: CalendarEvent) => {
    rememberFocus();
    mailStore.getState().setCalendarState({ calendarOpenId: event._id });
  };
  const saved = (payload: CalendarEventInput) => {
    const key = calendarKey(payload.account_id, payload.calendar_google_id);
    mailStore.getState().setCalendarHidden(key, false);
    const day = eventDay(payload);
    // Stay put when the saved event is already on screen.
    if (day < anchor || day > days.at(-1)!) navigate(day);
  };
  useEffect(() => {
    // A tick can drop a free row or move the now line above what is being
    // read; the rows on screen stay where they are.
    const timer = setInterval(() => {
      keepAnchor.current ??= scrollAnchor(feed.current, TICK_ROWS);
      setNow(Date.now());
    }, 30_000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (anchor === previousToday.current && today !== previousToday.current)
      setAnchor(today);
    previousToday.current = today;
  }, [today, anchor]);
  useEffect(() => {
    if (selected && (selected.deleted || selected.status === "cancelled" || !selectedCalendar))
      mailStore.getState().setCalendarState({ calendarOpenId: null });
  }, [selected, selectedCalendar]);
  useEffect(() => {
    const listener = (event: Event) => {
      const command = (event as CustomEvent<string>).detail;
      if (command === "new") create();
      if (command === "today") navigate(localDayKey());
      if (command === "previous") navigate(addCalendarDays(anchor, -1));
      if (command === "next") navigate(addCalendarDays(anchor, 1));
      if (command === "down" || command === "up") focusEvent(feed.current, command);
      if (command === "zoom-out") changeZoom(stepZoom(zoom, -1));
      if (command === "zoom-in") changeZoom(stepZoom(zoom, 1));
    };
    window.addEventListener("whisk:calendar-command", listener);
    return () => window.removeEventListener("whisk:calendar-command", listener);
  });
  // Which days the feed shows, measured on scroll, resize and whenever its
  // rows change.
  useEffect(() => {
    const element = feed.current;
    if (!element) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const next = visibleDays(element);
      setInView((previous) =>
        previous?.first === next?.first && previous?.last === next?.last ? previous : next,
      );
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measureRef.current = schedule;
    element.addEventListener("scroll", schedule, { passive: true });
    const observer = new ResizeObserver(schedule);
    observer.observe(element);
    return () => {
      element.removeEventListener("scroll", schedule);
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);
  useLayoutEffect(() => {
    const day = pendingDay.current;
    if (day && day <= days.at(-1)!) {
      pendingDay.current = null;
      scrollToDay(feed.current, day);
    }
    measureRef.current();
  }, [blocks, zoom, days]);
  // Whatever was at the top of the feed stays there across a zoom change
  // or a clock tick.
  useLayoutEffect(() => {
    const anchor = keepAnchor.current;
    keepAnchor.current = null;
    if (anchor && feed.current) restoreScrollAnchor(feed.current, anchor);
  }, [zoom, now]);
  // Ctrl or Cmd with the wheel, and a trackpad pinch (which arrives as a
  // wheel with ctrlKey), zoom the timeline instead of the page. One gesture
  // moves one level: after a step the rest of it is ignored until it pauses.
  const zoomRef = useRef({ zoom, changeZoom });
  zoomRef.current = { zoom, changeZoom };
  useEffect(() => {
    const element = feed.current;
    if (!element) return;
    let travel = 0;
    let spent = false;
    let idle: ReturnType<typeof setTimeout> | undefined;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      clearTimeout(idle);
      idle = setTimeout(() => {
        travel = 0;
        spent = false;
      }, 220);
      if (spent) return;
      travel += event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
      if (Math.abs(travel) < WHEEL_STEP) return;
      spent = true;
      const { zoom: current, changeZoom: change } = zoomRef.current;
      change(stepZoom(current, travel < 0 ? 1 : -1));
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      element.removeEventListener("wheel", onWheel);
      clearTimeout(idle);
    };
  }, []);
  const context: DayContext = {
    view,
    sharedNames,
    accounts: state.accounts,
    today,
    now,
    canCreate,
    zoom,
    pending: state.pending,
    onCreate: create,
    onOpen: open,
  };
  return (
    <div className="calendar-view" data-zoom={zoom}>
      <CalendarHeader
        anchor={anchor}
        today={today}
        minimum={minimum}
        maximum={maximum}
        canCreate={canCreate}
        newButton={newButton}
        onNavigate={navigate}
        onCreate={() => create()}
      />
      {canCreate && (
        <CalendarQuickAdd
          calendars={writable}
          onAdded={saved}
          onDetails={(range) => create(localDayKey(range.start), range, true)}
        />
      )}
      <CalendarToolbar
        accounts={accounts}
        calendars={calendars}
        visible={visible}
        preferences={preferences}
        syncError={state.calendarSyncError}
        zoom={zoom}
        onZoom={changeZoom}
      />
      {!!visible.length && (
        <CalendarOverview
          strip={strip}
          inView={inView}
          minimum={minimum}
          maximum={maximum}
          onPick={pickDay}
        />
      )}
      {accounts
        .filter((account) => account.provider !== "demo" && !account.calendar_enabled)
        .map((account) => (
          <div className="calendar-connect" key={account._id}>
            <div>
              <strong>{account.email}</strong>
              <p>Calendar not connected</p>
            </div>
            <button
              className="calendar-button"
              onClick={() => void openGmailAuth(true, account.email)}
            >
              Connect calendar
            </button>
          </div>
        ))}
      <div
        ref={feed}
        className="calendar-feed"
        role="region"
        aria-label="Calendar timeline"
        aria-busy={!state.calendarReady}
      >
        {!state.calendarReady && !calendars.length ? (
          <div className="calendar-empty is-loading" aria-hidden>
            {[0, 1, 2].map((index) => (
              <div className="calendar-skeleton" key={index}>
                <span />
                <div>
                  <i />
                  <i />
                </div>
              </div>
            ))}
          </div>
        ) : !calendars.length ? (
          <div className="calendar-empty">
            <h2>No calendars yet</h2>
            <p>Connect a Google account above to see its events here.</p>
          </div>
        ) : !visible.length ? (
          <div className="calendar-empty">
            <h2>Every calendar is hidden</h2>
            <button className="calendar-button" onClick={showAllCalendars}>
              Show all calendars
            </button>
          </div>
        ) : (
          blocks.map((block) => (
            <CalendarBlock key={block.day} block={block} context={context} />
          ))
        )}
        {!!visible.length && days.at(-1)! < maximum && (
          <button
            className="calendar-load-more"
            onClick={() => setCount((value) => value + PAGE)}
          >
            Show two more weeks
          </button>
        )}
        {!!visible.length && (
          <p className="calendar-range-note">
            <kbd>j</kbd>
            <kbd>k</kbd> move <kbd>↵</kbd> open <kbd>n</kbd> new <kbd>t</kbd>{" "}
            today <kbd>[</kbd>
            <kbd>]</kbd> day <kbd>-</kbd>
            <kbd>=</kbd> zoom
          </p>
        )}
      </div>
      {draft && (
        <EventComposer
          key={draft.event?._id ?? "new"}
          calendars={writable}
          accounts={state.accounts}
          {...draft}
          onClose={closeDraft}
          onSaved={saved}
        />
      )}
      {!draft &&
        selected &&
        selectedCalendar &&
        state.accounts[selected.account_id] &&
        !selected.deleted && (
          <EventDetail
            key={selected._id}
            event={selected}
            calendar={selectedCalendar}
            account={state.accounts[selected.account_id]}
            onClose={closeDetail}
            onEdit={() => {
              setDraft({ start: selected.start, end: selected.end, event: selected });
              mailStore.getState().setCalendarState({ calendarOpenId: null });
            }}
          />
        )}
    </div>
  );
}

/** Wheel travel, in pixels, that moves the zoom one level: one notch of a
 *  mouse wheel, or a deliberate pinch. */
const WHEEL_STEP = 40;

/** A row at the top of the feed: how far below the feed's top edge it
 *  starts, or, when the edge cuts through it, how far down it the edge
 *  falls (so a tall time-scaled row keeps the same moment at the top). */
type ScrollAnchor = { element: Element; offset: number; fraction: number };

/** Rows a zoom change keeps at the top: the same moment of the day. */
const ZOOM_ROWS =
  ".calendar-event, .calendar-grid-event, .calendar-gap, .calendar-now-line, .calendar-day";

/** Rows that survive a clock tick. A free row is re-keyed as its start
 *  moves with the clock, and the now line moves itself. */
const TICK_ROWS = ".calendar-event, .calendar-grid-event, .calendar-day";

/** The first of `rows` the feed's top edge crosses or sits above; failing
 *  that, the first day. None at the very top of the feed, which stays at
 *  the top. */
function scrollAnchor(feed: HTMLElement | null, selector: string): ScrollAnchor | null {
  if (!feed || feed.scrollTop <= 0) return null;
  const top = feed.getBoundingClientRect().top;
  const rows = feed.querySelectorAll(selector);
  let fallback: ScrollAnchor | null = null;
  for (const element of rows) {
    const box = element.getBoundingClientRect();
    if (box.bottom <= top + 1) continue;
    const anchor = {
      element,
      offset: Math.max(0, box.top - top),
      fraction: box.top < top && box.height ? (top - box.top) / box.height : 0,
    };
    if (!element.classList.contains("calendar-day")) return anchor;
    fallback ??= anchor;
  }
  return fallback;
}

/** Scrolls so the anchor's row sits where it was under the feed's top. */
function restoreScrollAnchor(feed: HTMLElement, anchor: ScrollAnchor): void {
  if (!anchor.element.isConnected) return;
  const box = anchor.element.getBoundingClientRect();
  const top = feed.getBoundingClientRect().top;
  const moved = box.top + anchor.fraction * box.height - anchor.offset - top;
  // Left alone when nothing moved, so a fling on a touch screen goes on.
  if (Math.abs(moved) >= 0.5) feed.scrollTop += moved;
}

type DayRange = { first: string; last: string };

/** The first and last day with a row on screen in the feed, ignoring a
 *  sliver at either edge. */
function visibleDays(feed: HTMLElement): DayRange | null {
  const box = feed.getBoundingClientRect();
  let first: string | null = null;
  let last: string | null = null;
  for (const section of feed.querySelectorAll<HTMLElement>("section[data-day]")) {
    const rect = section.getBoundingClientRect();
    if (rect.bottom <= box.top + 24) continue;
    if (rect.top >= box.bottom - 24) break;
    first ??= section.dataset.day!;
    last = section.dataset.last ?? section.dataset.day!;
  }
  return first && last ? { first, last } : null;
}

/** Scrolls the feed so the row holding `day` sits at its top, with the
 *  week or month heading that leads into it. */
function scrollToDay(feed: HTMLElement | null, day: string): void {
  if (!feed) return;
  const section = Array.from(feed.querySelectorAll<HTMLElement>("section[data-day]")).find(
    (row) => row.dataset.day! <= day && day <= (row.dataset.last ?? row.dataset.day!),
  );
  if (!section) return;
  let target: Element = section;
  while (target.previousElementSibling?.matches(".calendar-week, .calendar-month"))
    target = target.previousElementSibling;
  const lead = target === section ? 0 : 12;
  const top =
    target.getBoundingClientRect().top - feed.getBoundingClientRect().top + feed.scrollTop - lead;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  feed.scrollTo({ top: Math.max(0, top), behavior: reduce ? "auto" : "smooth" });
}

/** j/k: move focus to the next or previous event in the feed, clamped at
 *  the ends; from nothing focused, the first (down) or last (up). */
function focusEvent(feed: HTMLElement | null, command: "down" | "up"): void {
  const buttons = Array.from(
    feed?.querySelectorAll<HTMLButtonElement>("[data-event-id]") ?? [],
  );
  const index = buttons.findIndex((button) => button === document.activeElement);
  const step = command === "down" ? 1 : -1;
  const next =
    buttons[
      index < 0
        ? command === "down"
          ? 0
          : buttons.length - 1
        : Math.max(0, Math.min(buttons.length - 1, index + step))
    ];
  next?.focus({ preventScroll: true });
  next?.scrollIntoView({ block: "nearest" });
}
