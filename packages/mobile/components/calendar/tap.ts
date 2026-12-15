// How far a finger may travel and still be a tap. iOS treats a touch that
// moves more than about 10pt as a drag, never a tap.
export const TAP_SLOP = 10;

export type TouchPoint = { pageX: number; pageY: number };

/** Whether a touch has moved from `start` far enough to stop being a tap. */
export function leftTap(start: TouchPoint | null, point: TouchPoint, slop = TAP_SLOP): boolean {
  if (!start) return false;
  return Math.hypot(point.pageX - start.pageX, point.pageY - start.pageY) > slop;
}
