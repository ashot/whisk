import React, { useSyncExternalStore } from "react";
import { eventJoinUrl, safeCalendarUrl } from "@mail/shared/src/lib/calendar";
import type { CalendarEvent } from "@mail/shared/src/lib/calendarTypes";

// The rich part of an event card in the feed: who is coming, a map of
// where, and previews of the links in its notes. Maps and previews load
// from the network, so offline they fall back to the plain place and link.

function subscribeOnline(listener: () => void) {
  window.addEventListener("online", listener);
  window.addEventListener("offline", listener);
  return () => {
    window.removeEventListener("online", listener);
    window.removeEventListener("offline", listener);
  };
}

export function useOnline(): boolean {
  return useSyncExternalStore(subscribeOnline, () => navigator.onLine);
}

/** The place to put on a map, or null when the location is a link, a call
 *  or too vague to find. */
export function mappablePlace(event: Pick<CalendarEvent, "location" | "conference_url">): string | null {
  const text = event.location?.trim() ?? "";
  if (text.length < 3 || safeCalendarUrl(text) || /https?:\/\//i.test(text)) return null;
  if (/\b(zoom|google meet|meet\.google|teams|webex|hangout|phone|call|tbd|online|virtual|remote)\b/i.test(text))
    return null;
  return text;
}

export function mapsLink(place: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}`;
}

/** An embedded map of a place, or its name and a link when offline. */
export function EventMap({ place, tall = false }: { place: string; tall?: boolean }): React.ReactElement {
  const online = useOnline();
  return (
    <div className={`calendar-map${tall ? " is-tall" : ""}`}>
      {online ? (
        <iframe
          title={`Map of ${place}`}
          src={`https://maps.google.com/maps?q=${encodeURIComponent(place)}&z=15&output=embed`}
          loading="lazy"
          referrerPolicy="no-referrer"
        />
      ) : (
        <div className="calendar-map-offline">
          <strong>📍 {place}</strong>
          <span>The map loads when you are back online</span>
        </div>
      )}
      <a className="calendar-map-open" href={mapsLink(place)} target="_blank" rel="noreferrer">
        Directions ↗
      </a>
    </div>
  );
}

type LinkPreview = { url: string; host: string; video: string | null };

/** Links in an event's notes worth a preview, at most three, leaving out
 *  the meeting link the card already offers. */
export function eventLinks(event: CalendarEvent): LinkPreview[] {
  const join = eventJoinUrl(event);
  const text = (event.description ?? "").replace(/<[^>]+>/g, " ");
  const seen = new Set<string>();
  const out: LinkPreview[] = [];
  for (const match of text.matchAll(/https?:\/\/[^\s"'<>)]+/g)) {
    const url = safeCalendarUrl(match[0].replace(/[.,;]+$/, ""));
    if (!url || url === join || seen.has(url)) continue;
    seen.add(url);
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      continue;
    }
    const host = parsed.hostname.replace(/^www\./, "");
    // Meeting links and Google's own calendar furniture are not news.
    if (/(^|\.)(zoom\.us|meet\.google\.com|teams\.microsoft\.com|calendar\.google\.com)$/.test(host)) continue;
    const video =
      host === "youtu.be"
        ? parsed.pathname.slice(1)
        : host.endsWith("youtube.com")
          ? parsed.searchParams.get("v")
          : null;
    out.push({ url, host, video: video && /^[\w-]{6,}$/.test(video) ? video : null });
    if (out.length === 3) break;
  }
  return out;
}

/** The first sentence or two of an event's notes, as plain text. */
export function notesSnippet(event: CalendarEvent): string | null {
  const text = (event.description ?? "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return null;
  return text.length > 180 ? `${text.slice(0, 177).trimEnd()}…` : text;
}

const AVATAR_TINTS = ["blue", "green", "orange", "violet", "cyan", "magenta"];

function initials(name: string): string {
  const parts = name.replace(/@.*/, "").split(/[\s._-]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
}

function tint(email: string): string {
  let hash = 0;
  for (const char of email) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return AVATAR_TINTS[Math.abs(hash) % AVATAR_TINTS.length];
}

/** Who else is coming, as a stack of faces and a line of names. */
export function EventPeople({ event }: { event: CalendarEvent }): React.ReactElement | null {
  const others = event.attendees.filter((guest) => !guest.self);
  if (!others.length) return null;
  const going = others.filter((guest) => guest.response_status === "accepted").length;
  const name = (guest: (typeof others)[number]) => guest.name?.split(" ")[0] || guest.email.split("@")[0];
  const named = others.slice(0, 2).map(name);
  const line =
    others.length <= 2
      ? named.join(" and ")
      : `${named.join(", ")} and ${others.length - 2} other${others.length === 3 ? "" : "s"}`;
  return (
    <div className="calendar-people">
      <span className="calendar-faces" aria-hidden>
        {others.slice(0, 5).map((guest) => (
          <i key={guest.email} data-tint={tint(guest.email)} title={guest.name || guest.email}>
            {initials(guest.name || guest.email)}
          </i>
        ))}
      </span>
      <span>
        With {line}
        {going > 0 && <small> · {going} going</small>}
      </span>
    </div>
  );
}

/** Everything rich about an event, for its card in the feed. */
export function EventEmbeds({ event }: { event: CalendarEvent }): React.ReactElement | null {
  const place = mappablePlace(event);
  const links = eventLinks(event);
  const notes = notesSnippet(event);
  const people = event.attendees.some((guest) => !guest.self);
  if (!place && !links.length && !notes && !people) return null;
  return (
    <div className="calendar-embeds">
      {notes && <p className="calendar-notes">{notes}</p>}
      <EventPeople event={event} />
      {place && <EventMap place={place} />}
      {links.length > 0 && (
        <div className="calendar-links">
          {links.map((link) =>
            link.video ? (
              <a key={link.url} className="calendar-link is-video" href={link.url} target="_blank" rel="noreferrer">
                <img src={`https://i.ytimg.com/vi/${link.video}/mqdefault.jpg`} alt="" loading="lazy" />
                <span>▶ YouTube</span>
              </a>
            ) : (
              <a key={link.url} className="calendar-link" href={link.url} target="_blank" rel="noreferrer">
                <img
                  src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(link.host)}&sz=32`}
                  alt=""
                  loading="lazy"
                />
                <span>{link.host}</span>
              </a>
            ),
          )}
        </div>
      )}
    </div>
  );
}
