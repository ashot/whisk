// What a tersemail:// link names inside the calendar. Pure, so the deep
// link handler (app/+native-intent.tsx) can be tested without the router.

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The calendar route a link names, or null for any other link. */
export function calendarLink(path: string): { screen: "calendar"; day?: string } | { screen: "event"; id: string } | null {
  const rest = path.replace(/^[a-z][\w+.-]*:\/\//i, "").replace(/^\/+/, "");
  const [route, query = ""] = rest.split("?");
  const parts = route.split("/").filter(Boolean);
  if (parts.length === 1 && parts[0] === "calendar") {
    const day = query
      .split("&")
      .map((kv) => kv.split("="))
      .find(([k]) => k === "day")?.[1];
    return { screen: "calendar", day: day && DAY.test(day) ? day : undefined };
  }
  if (parts.length === 2 && parts[0] === "event" && parts[1] !== "edit") {
    let id = parts[1];
    try {
      id = decodeURIComponent(id);
    } catch {}
    return { screen: "event", id };
  }
  return null;
}
