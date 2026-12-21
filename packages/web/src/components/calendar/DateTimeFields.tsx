import React, {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { addCalendarDays, localDayKey } from "@mail/shared/src/lib/calendar";
import {
  addMonths,
  dayLabel,
  monthLabel,
  monthOf,
  monthWeeks,
  nearestSlot,
  parseTimeText,
  timeLabel,
  timeSlots,
  weekdayLabels,
} from "@mail/shared/src/lib/calendarPickers";
import { WEEK_STARTS_ON } from "@mail/shared/src/lib/calendarTimeline";
import { Chevron } from "./Chevron";

/** A panel under a field. It lives in the top layer (the popover
 *  attribute), so the modal dialog around it can neither clip it nor sit
 *  over it. It flips above the field when there is no room below, and closes
 *  on a press outside the field or the panel. */
function useAnchoredPanel(
  open: boolean,
  anchor: React.RefObject<HTMLElement | null>,
  onClose: () => void,
) {
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useLayoutEffect(() => {
    const el = panel.current;
    if (!open || !el || !anchor.current) return;
    if (!el.matches(":popover-open")) el.showPopover();
    const place = () => {
      const field = anchor.current!.getBoundingClientRect();
      const box = el.getBoundingClientRect();
      const below = window.innerHeight - field.bottom - 8;
      const top =
        below >= box.height || field.top < box.height + 8
          ? field.bottom + 4
          : field.top - box.height - 4;
      el.style.top = `${Math.max(8, top)}px`;
      el.style.left = `${Math.max(8, Math.min(field.left, window.innerWidth - box.width - 8))}px`;
    };
    place();
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!el.contains(target) && !anchor.current?.contains(target))
        close.current();
    };
    const onScroll = (event: Event) => {
      if (!el.contains(event.target as Node)) place();
    };
    document.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", place);
    return () => {
      document.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", place);
      if (el.matches(":popover-open")) el.hidePopover();
    };
  }, [open, anchor]);
  return panel;
}

function CalendarIcon(): React.ReactElement {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <rect x="3.5" y="4.5" width="13" height="12" rx="2" />
      <path d="M3.5 8.5h13M7 2.75v3.5M13 2.75v3.5" />
    </svg>
  );
}

export function DateField({
  label,
  hint,
  value,
  min,
  onChange,
}: {
  label: string;
  hint?: React.ReactNode;
  value: string;
  /** Days before this one cannot be picked. */
  min?: string;
  onChange: (day: string) => void;
}): React.ReactElement {
  const id = useId();
  const field = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [focus, setFocus] = useState(value);
  const [month, setMonth] = useState(() => monthOf(value));
  const panel = useAnchoredPanel(open, field, () => setOpen(false));
  const today = localDayKey();
  const weeks = useMemo(() => monthWeeks(month, WEEK_STARTS_ON), [month]);
  const weekdays = useMemo(() => weekdayLabels(WEEK_STARTS_ON), []);

  const show = () => {
    setFocus(value);
    setMonth(monthOf(value));
    setOpen(true);
  };
  const hide = () => {
    setOpen(false);
    button.current?.focus();
  };
  const pick = (day: string) => {
    if (min && day < min) return;
    onChange(day);
    hide();
  };
  const moveFocus = (day: string) => {
    setFocus(day);
    setMonth(monthOf(day));
  };
  useEffect(() => {
    if (!open) return;
    panel.current
      ?.querySelector<HTMLButtonElement>(`[data-day="${focus}"]`)
      ?.focus();
  }, [open, focus, month, panel]);

  const onGridKey = (event: React.KeyboardEvent) => {
    const step: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -7,
      ArrowDown: 7,
    };
    if (event.key in step) moveFocus(addCalendarDays(focus, step[event.key]));
    else if (event.key === "PageUp" || event.key === "PageDown") {
      const target = addMonths(monthOf(focus), event.key === "PageUp" ? -1 : 1);
      const day = Math.min(Number(focus.slice(8)), 28);
      moveFocus(`${target.slice(0, 8)}${String(day).padStart(2, "0")}`);
    } else if (event.key === "Home") moveFocus(today);
    else if (event.key === "Escape") hide();
    else return;
    // Escape stops here so it closes the panel, not the dialog under it.
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <div className="calendar-field" ref={field}>
      <span id={`${id}-label`}>
        {label}
        {hint}
      </span>
      <button
        ref={button}
        type="button"
        className="calendar-picker-button"
        aria-labelledby={`${id}-label ${id}-value`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" && !open) {
            event.preventDefault();
            show();
          }
        }}
      >
        <span id={`${id}-value`}>{dayLabel(value, today)}</span>
        <CalendarIcon />
      </button>
      <div
        ref={panel}
        popover="manual"
        role="dialog"
        aria-label={`Choose ${label.toLowerCase()} date`}
        className="calendar-picker-panel calendar-month"
        onKeyDown={onGridKey}
        onBlur={(event) => {
          const next = event.relatedTarget as Node | null;
          if (next && !event.currentTarget.contains(next)) setOpen(false);
        }}
      >
        {open && (
          <>
            <div className="calendar-month-head">
              <button
                type="button"
                className="calendar-month-step"
                aria-label="Previous month"
                onClick={() => setMonth((m) => addMonths(m, -1))}
              >
                <Chevron left />
              </button>
              <strong aria-live="polite">{monthLabel(month)}</strong>
              <button
                type="button"
                className="calendar-month-step"
                aria-label="Next month"
                onClick={() => setMonth((m) => addMonths(m, 1))}
              >
                <Chevron />
              </button>
            </div>
            <div className="calendar-month-grid" role="grid">
              <div role="row" className="calendar-month-week">
                {weekdays.map((name, i) => (
                  <span key={i} role="columnheader" className="calendar-month-dow">
                    {name}
                  </span>
                ))}
              </div>
              {weeks.map((week) => (
                <div role="row" className="calendar-month-week" key={week[0]}>
                  {week.map((day) => {
                    const outside = monthOf(day) !== month;
                    const blocked = Boolean(min && day < min);
                    return (
                      <button
                        key={day}
                        type="button"
                        role="gridcell"
                        data-day={day}
                        tabIndex={day === focus ? 0 : -1}
                        aria-selected={day === value}
                        aria-current={day === today ? "date" : undefined}
                        aria-label={dayLabel(day, "")}
                        disabled={blocked}
                        className={[
                          "calendar-month-day",
                          outside && "is-outside",
                          day === value && "is-selected",
                          day === today && "is-today",
                        ]
                          .filter(Boolean)
                          .join(" ")}
                        onClick={() => pick(day)}
                      >
                        {Number(day.slice(8))}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
            <div className="calendar-month-foot">
              <button type="button" onClick={() => pick(today)} disabled={Boolean(min && today < min)}>
                Today
              </button>
              <button
                type="button"
                onClick={() => pick(addCalendarDays(today, 1))}
                disabled={Boolean(min && addCalendarDays(today, 1) < min)}
              >
                Tomorrow
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export function TimeField({
  label,
  value,
  after,
  day,
  onChange,
}: {
  label: string;
  value: string;
  /** For an end time: the start, so the list begins after it and shows the
   *  length each choice makes. */
  after?: { day: string; time: string };
  day?: string;
  onChange: (time: string) => void;
}): React.ReactElement {
  const id = useId();
  const field = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const slots = useMemo(() => timeSlots(after, day), [after?.day, after?.time, day]);
  const typed = draft === null ? value : parseTimeText(draft, value);
  const [active, setActive] = useState(-1);
  const panel = useAnchoredPanel(open, field, () => {
    setOpen(false);
  });

  const show = () => {
    setActive(nearestSlot(slots, value));
    setOpen(true);
  };
  const commit = (time: string | null) => {
    if (time && time !== value) onChange(time);
    setDraft(null);
  };
  useLayoutEffect(() => {
    if (!open || active < 0) return;
    const option = panel.current?.querySelector<HTMLElement>(
      `[data-index="${active}"]`,
    );
    if (!option || !panel.current) return;
    const list = panel.current;
    const top = option.offsetTop;
    if (top < list.scrollTop || top + option.offsetHeight > list.scrollTop + list.clientHeight)
      list.scrollTop = top - list.clientHeight / 2 + option.offsetHeight / 2;
  }, [open, active, panel]);

  return (
    <div className="calendar-field calendar-time-field" ref={field}>
      <span className="calendar-sr" id={`${id}-label`}>
        {label}
      </span>
      <input
        ref={input}
        type="text"
        inputMode="text"
        autoComplete="off"
        spellCheck={false}
        role="combobox"
        aria-labelledby={`${id}-label`}
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-activedescendant={open && active >= 0 ? `${id}-${active}` : undefined}
        aria-invalid={draft !== null && !typed}
        value={draft ?? timeLabel(value)}
        onFocus={(event) => {
          event.currentTarget.select();
          show();
        }}
        onClick={() => !open && show()}
        onBlur={() => {
          commit(draft === null ? null : typed);
          setOpen(false);
        }}
        onChange={(event) => {
          const text = event.target.value;
          setDraft(text);
          if (!open) setOpen(true);
          const parsed = parseTimeText(text, value);
          if (parsed) setActive(nearestSlot(slots, parsed));
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            if (!open) return show();
            const next = Math.max(
              0,
              Math.min(slots.length - 1, active + (event.key === "ArrowDown" ? 1 : -1)),
            );
            setActive(next);
            setDraft(slots[next] ? slots[next].label : draft);
          } else if (event.key === "Enter") {
            if (!open && draft === null) return;
            event.preventDefault();
            commit(typed ?? slots[active]?.time ?? null);
            setOpen(false);
          } else if (event.key === "Escape" && (open || draft !== null)) {
            event.preventDefault();
            event.stopPropagation();
            setDraft(null);
            setOpen(false);
          }
        }}
      />
      <div
        ref={panel}
        popover="manual"
        id={`${id}-list`}
        role="listbox"
        aria-labelledby={`${id}-label`}
        className="calendar-picker-panel calendar-time-list"
      >
        {open &&
          slots.map((slot, index) => (
            <div
              key={slot.time}
              id={`${id}-${index}`}
              data-index={index}
              role="option"
              aria-selected={slot.time === value}
              className={[
                "calendar-time-option",
                index === active && "is-active",
                slot.time === value && "is-selected",
              ]
                .filter(Boolean)
                .join(" ")}
              // Keeps focus in the input, so blur does not commit the draft
              // over the slot being clicked.
              onPointerDown={(event) => event.preventDefault()}
              onPointerMove={() => setActive(index)}
              onClick={() => {
                commit(slot.time);
                setOpen(false);
              }}
            >
              <span>{slot.label}</span>
              {slot.hint && <small>{slot.hint}</small>}
            </div>
          ))}
      </div>
    </div>
  );
}
