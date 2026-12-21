import React, { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { editableEvent, eventJoinUrl, locationLabel } from "@mail/shared/src/lib/calendar";
import { eventCalendar, eventWriteState, minuteOfDay } from "@mail/shared/src/lib/calendarLayout";
import {
  dayGrid,
  dayMinuteStamp,
  gridMinute,
  gridY,
  movedRange,
  pickedRange,
  snapMinute,
  type DayGrid,
  type GridCard,
} from "@mail/shared/src/lib/calendarGrid";
import { agendaEventFacts, type AgendaDay } from "@mail/shared/src/lib/calendarTimeline";
import type { CalendarEvent } from "@mail/shared/src/lib/calendarTypes";
import type { DayContext } from "./CalendarDay";
import { clock, hourLabel } from "./format";
import { saveEventPatch } from "./saveEventPatch";

// The timeline view of a day: an hour rail on the left, events drawn to
// scale beside it, and long empty stretches folded into a thin bar. Drag
// an event to move it (to another day too), drag its bottom edge to change
// its length, and drag on empty time to make a new one. Every change is a
// local write that syncs behind it.

/** Pixels a pointer travels before a press becomes a drag. */
const DRAG_START = 4;

/** Each day's grid on screen, so a drag can land on any of them. */
const lanes = new Map<string, { grid: DayGrid; element: HTMLElement }>();

type Ghost = {
  kind: "move" | "resize" | "create";
  day: string;
  start: number;
  end: number;
  eventId?: string;
  color?: string;
  title?: string;
};

// The drag in progress, shared by every day's grid so its preview can draw
// on whichever day the pointer is over.
let ghost: Ghost | null = null;
const listeners = new Set<() => void>();
function setGhost(next: Ghost | null) {
  ghost = next;
  for (const listener of listeners) listener();
}
function useGhost(): Ghost | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => ghost,
  );
}

/** The day grid under a point on screen, and the minute there. */
function laneAt(x: number, y: number): { day: string; minute: number } | null {
  for (const element of document.elementsFromPoint(x, y)) {
    const day = (element as HTMLElement).dataset?.gridDay;
    const lane = day && lanes.get(day);
    if (lane) return { day, minute: gridMinute(lane.grid, y - lane.element.getBoundingClientRect().top) };
  }
  return null;
}

/** Scrolls the feed while a drag holds the pointer near its top or bottom
 *  edge. Returns a function that stops it. */
function edgeScroll(feed: HTMLElement | null, pointer: { y: number }, onScroll: () => void) {
  let frame = 0;
  const step = () => {
    if (feed) {
      const box = feed.getBoundingClientRect();
      const edge = 56;
      const speed =
        pointer.y < box.top + edge
          ? -Math.ceil((box.top + edge - pointer.y) / 4)
          : pointer.y > box.bottom - edge
            ? Math.ceil((pointer.y - (box.bottom - edge)) / 4)
            : 0;
      if (speed) {
        feed.scrollTop += speed;
        onScroll();
      }
    }
    frame = requestAnimationFrame(step);
  };
  frame = requestAnimationFrame(step);
  return () => cancelAnimationFrame(frame);
}

/** Swallows the click a drag's release would send to what it started on. */
function swallowNextClick() {
  const swallow = (event: MouseEvent) => {
    event.stopPropagation();
    event.preventDefault();
  };
  window.addEventListener("click", swallow, { capture: true, once: true });
  setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 0);
}

const rangeLabel = (start: number, end: number) => clock.formatRange(start, end);

export function CalendarTimeGrid({
  layout,
  context,
}: {
  layout: AgendaDay;
  context: DayContext;
}): React.ReactElement {
  const { day, isToday } = layout;
  const [open, setOpen] = useState<ReadonlySet<number>>(() => new Set());
  const now = isToday ? context.now : undefined;
  const grid = useMemo(() => dayGrid(layout.events, day, { now, open }), [layout.events, day, now, open]);
  const lane = useRef<HTMLDivElement>(null);
  const touched = useRef(false);
  const live = useGhost();
  useLayoutEffect(() => {
    const element = lane.current;
    if (!element) return;
    lanes.set(day, { grid, element });
    return () => {
      if (lanes.get(day)?.element === element) lanes.delete(day);
    };
  }, [day, grid]);

  const colorOf = (event: CalendarEvent) =>
    eventCalendar(context.view, event)?.color || "var(--m-accent)";
  const canEdit = (event: CalendarEvent) => {
    const calendar = eventCalendar(context.view, event);
    return !!calendar && editableEvent(event, calendar);
  };

  /** Follows one press on the lane until release: a drag moves, resizes
   *  or creates; a plain click opens a fold or starts a new event there. */
  const press = (
    down: React.PointerEvent,
    kind: Ghost["kind"],
    card?: GridCard,
  ) => {
    // On a touch screen a drag scrolls; a tap is handled as a click.
    if (down.button !== 0 || down.pointerType === "touch") return;
    if (kind === "create" && !context.canCreate) return;
    const feed = (down.currentTarget as HTMLElement).closest<HTMLElement>(".calendar-feed");
    const startX = down.clientX;
    const startY = down.clientY;
    const pointer = { x: startX, y: startY };
    const origin = laneAt(startX, startY);
    if (!origin) return;
    // Where in the event it was picked up, so it moves under the pointer.
    const grab = card ? origin.minute - card.from : 0;
    const anchor = origin.minute;
    let dragging = false;
    let landed: Ghost | null = null;
    const target = (): Ghost | null => {
      const at = laneAt(pointer.x, pointer.y);
      if (!at) return landed;
      const base = {
        kind,
        day: at.day,
        eventId: card?.event._id,
        color: card ? colorOf(card.event) : undefined,
        title: card?.event.summary,
      };
      if (kind === "move" && card) return { ...base, ...movedRange(card.event, at.day, at.minute - grab) };
      if (kind === "resize" && card) {
        // A resize stays on its own day.
        const own = lanes.get(day);
        const minute = own ? gridMinute(own.grid, pointer.y - own.element.getBoundingClientRect().top) : at.minute;
        const end = dayMinuteStamp(day, Math.max(snapMinute(minute), card.from + 15));
        return { ...base, day, start: card.event.start, end };
      }
      if (at.day !== origin.day) return landed;
      return { ...base, ...pickedRange(day, anchor, at.minute) };
    };
    const update = () => {
      landed = target();
      setGhost(landed);
    };
    const stopScroll = edgeScroll(feed, pointer, () => dragging && update());
    const move = (event: PointerEvent) => {
      pointer.x = event.clientX;
      pointer.y = event.clientY;
      if (!dragging && Math.hypot(pointer.x - startX, pointer.y - startY) < DRAG_START) return;
      if (!dragging) {
        dragging = true;
        document.documentElement.classList.add("is-calendar-dragging");
      }
      update();
    };
    const finish = (cancelled: boolean) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", escape);
      stopScroll();
      document.documentElement.classList.remove("is-calendar-dragging");
      const result = landed;
      setGhost(null);
      if (!dragging) return false;
      swallowNextClick();
      if (cancelled || !result) return true;
      if (card && (result.start !== card.event.start || result.end !== card.event.end))
        saveEventPatch(card.event, { start: result.start, end: result.end });
      if (kind === "create") context.onCreate(result.day, { start: result.start, end: result.end }, true);
      return true;
    };
    const up = () => {
      if (finish(false) || card) return;
      // A click on empty time: a half hour from the quarter hour there.
      const fold = (down.target as HTMLElement).closest<HTMLElement>("[data-fold]");
      if (fold) {
        const from = Number(fold.dataset.fold);
        setOpen((current) => new Set(current).add(from));
        return;
      }
      const minute = Math.floor(anchor / 15) * 15;
      context.onCreate(day, pickedRange(day, minute, minute + 30, 30), true);
    };
    const cancel = () => finish(true);
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") finish(true);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", escape);
    if (kind !== "create") down.stopPropagation();
    // Keeps the press from selecting text as it drags.
    down.preventDefault();
  };

  const nowY = now !== undefined ? gridY(grid, minuteOfDay(now, day)) : null;
  const shownGhost = live && live.day === day ? live : null;
  const folds = grid.segments.filter((segment) => segment.fold);
  const onlyFold = grid.segments.length === 1;
  return (
    <div
      className={`calendar-grid${live ? " is-dragging" : ""}`}
      style={{ height: grid.height }}
    >
      <div className="calendar-grid-rail" aria-hidden>
        {grid.hours.map((hour) => (
          <span key={hour.minute} style={{ top: hour.y }}>
            {hourLabel.format(dayMinuteStamp(day, hour.minute))}
          </span>
        ))}
      </div>
      <div
        ref={lane}
        className="calendar-grid-lane"
        data-grid-day={day}
        onPointerDown={(event) => {
          touched.current = event.pointerType === "touch";
          press(event, "create");
        }}
        onClick={(event) => {
          // A tap on empty time, where no drag handled the press.
          if (!touched.current || event.target !== event.currentTarget || !context.canCreate) return;
          const at = laneAt(event.clientX, event.clientY);
          if (!at) return;
          const minute = Math.floor(at.minute / 15) * 15;
          context.onCreate(day, pickedRange(day, minute, minute + 30, 30), true);
        }}
      >
        {grid.hours.map((hour) => (
          <i key={hour.minute} className="calendar-grid-line" style={{ top: hour.y }} />
        ))}
        {folds.map((segment) => (
          <button
            key={segment.from}
            type="button"
            className="calendar-grid-fold"
            data-fold={segment.from}
            style={{ top: segment.top, height: segment.height }}
            aria-label={`Show ${rangeLabel(dayMinuteStamp(day, segment.from), dayMinuteStamp(day, segment.to))}`}
            onClick={(event) => {
              // A key press or a tap opens it; a mouse press is handled on
              // release.
              if (event.detail === 0 || touched.current)
                setOpen((current) => new Set(current).add(segment.from));
            }}
          >
            <span>
              {onlyFold
                ? context.canCreate
                  ? "Nothing scheduled · drag or click to plan"
                  : "Nothing scheduled"
                : segment.from === 0
                  ? `Before ${hourLabel.format(dayMinuteStamp(day, segment.to))}`
                  : segment.to === 24 * 60
                    ? `After ${hourLabel.format(dayMinuteStamp(day, segment.from))}`
                    : `${rangeLabel(dayMinuteStamp(day, segment.from), dayMinuteStamp(day, segment.to))} free`}
            </span>
          </button>
        ))}
        {grid.cards.map((card) => (
          <GridEventCard
            key={card.event._id}
            card={card}
            day={day}
            context={context}
            color={colorOf(card.event)}
            editable={canEdit(card.event)}
            dragging={live?.eventId === card.event._id}
            onPress={press}
          />
        ))}
        {nowY !== null && (
          <div className="calendar-grid-now" style={{ top: nowY }} role="separator" aria-label={`Now, ${clock.format(now!)}`}>
            <span>{clock.format(now!)}</span>
          </div>
        )}
        {shownGhost && <GridGhost ghost={shownGhost} grid={grid} day={day} />}
      </div>
    </div>
  );
}

function GridEventCard({
  card,
  day,
  context,
  color,
  editable,
  dragging,
  onPress,
}: {
  card: GridCard;
  day: string;
  context: DayContext;
  color: string;
  editable: boolean;
  dragging: boolean;
  onPress: (event: React.PointerEvent, kind: Ghost["kind"], card?: GridCard) => void;
}): React.ReactElement {
  const { event } = card;
  const facts = agendaEventFacts(event, day, context.now, context.today);
  const join = eventJoinUrl(event);
  const place = locationLabel(event.location);
  const tight = card.height < 40;
  return (
    <article
      className={[
        "calendar-grid-event",
        facts.past && "is-past",
        facts.live && "is-live",
        facts.declined && "is-declined",
        event.my_response === "tentative" && "is-tentative",
        event.my_response === "needsAction" && "is-unanswered",
        editable && "is-editable",
        tight && "is-tight",
        dragging && "is-lifted",
      ]
        .filter(Boolean)
        .join(" ")}
      style={
        {
          top: card.top,
          height: card.height,
          left: `calc(${card.column} / ${card.columns} * 100%)`,
          width: `calc(100% / ${card.columns} - 3px)`,
          "--calendar-color": color,
        } as React.CSSProperties
      }
      onPointerDown={(down) => {
        if ((down.target as HTMLElement).closest("a, .calendar-grid-resize")) return;
        if (editable) onPress(down, "move", card);
        else down.stopPropagation();
      }}
    >
      <button
        className="calendar-event-open"
        data-event-id={event._id}
        onClick={() => context.onOpen(event)}
        title={editable ? "Drag to move · drag the bottom edge to change its length" : undefined}
      >
        <span className="calendar-grid-title">{event.summary || "Untitled event"}</span>
        <span className="calendar-grid-when">
          {clock.formatRange(event.start, event.end)}
          {place && !tight && <span className="calendar-grid-place"> · {place}</span>}
        </span>
        {event.write_error ? (
          <small className="calendar-event-error">Not synced</small>
        ) : eventWriteState(event, context.pending) === "pending" ? (
          <small className="calendar-pending">Waiting to sync</small>
        ) : null}
      </button>
      {join && facts.joinable && (
        <a className="calendar-inline-join" href={join} target="_blank" rel="noreferrer">
          Join
        </a>
      )}
      {editable && (
        <span
          className="calendar-grid-resize"
          aria-hidden
          onPointerDown={(down) => onPress(down, "resize", card)}
        />
      )}
    </article>
  );
}

function GridGhost({ ghost, grid, day }: { ghost: Ghost; grid: DayGrid; day: string }): React.ReactElement {
  const top = gridY(grid, minuteOfDay(ghost.start, day));
  const bottom = gridY(grid, minuteOfDay(ghost.end, day));
  return (
    <div
      className={`calendar-grid-ghost is-${ghost.kind}`}
      style={
        {
          top,
          height: Math.max(22, bottom - top),
          "--calendar-color": ghost.color ?? "var(--m-accent)",
        } as React.CSSProperties
      }
      aria-hidden
    >
      {ghost.title && <strong>{ghost.title}</strong>}
      <span>{rangeLabel(ghost.start, ghost.end)}</span>
    </div>
  );
}
