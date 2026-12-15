import { localDayStart } from "@mail/shared/src/lib/calendar";

const shortDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

const lastDay = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return `${month}-${String(new Date(y, m, 0).getDate()).padStart(2, "0")}`;
};

/** The note under a month with days past the synced window (they can't
 *  open), e.g. "Synced through Feb 14"; null when all of it is synced. */
export function horizonNote(month: string, min: string, max: string): string | null {
  const after = lastDay(month) > max && `${month}-01` <= max;
  const before = `${month}-01` < min && lastDay(month) >= min;
  const date = (day: string) => shortDate.format(localDayStart(day));
  if (after && before) return `Synced ${date(min)} to ${date(max)}`;
  if (after) return `Synced through ${date(max)}`;
  if (before) return `Synced from ${date(min)}`;
  return null;
}
