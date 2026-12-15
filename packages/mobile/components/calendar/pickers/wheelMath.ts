// Row arithmetic for a looping picker wheel. A looping wheel draws its `n`
// items `copies` times over and rests in the middle copy; these say which
// row is which item, where a row rests, and the short way round to an item.

/** The item a row shows. */
export function itemAt(row: number, n: number): number {
  return ((row % n) + n) % n;
}

/** Where the wheel rests for item `i`: that item in the middle copy (or the
 *  item itself, on a wheel that does not loop). */
export function restRow(i: number, n: number, copies: number): number {
  return Math.floor(copies / 2) * n + i;
}

/** The row to turn to for item `i` from row `from`: the nearest one showing
 *  it, either way round, kept inside the `n * copies` rows drawn. */
export function nearestRow(from: number, i: number, n: number, copies: number): number {
  let delta = itemAt(i - from, n);
  if (delta > n / 2) delta -= n;
  const near = from + delta;
  return near >= 0 && near < n * copies ? near : restRow(i, n, copies);
}

/** How quickly a flung wheel slows. iOS projects a fling of `v` points per
 *  second `v * rate / (1 - rate) / 1000` points past the release, and the
 *  scroll view then snaps on to the next row in the fling's direction. The
 *  system "fast" rate (0.99) carries a short 800pt/s flick two more rows on
 *  top of the finger's own travel; this keeps such a flick to about one,
 *  like the iOS picker, while a hard fling still spins several. */
export const WHEEL_DECELERATION = 0.98;

/** How far past the release a fling of `velocity` points per second coasts
 *  at deceleration `rate`, before the snap to a row. */
export function flingDistance(velocity: number, rate = WHEEL_DECELERATION): number {
  return (velocity * rate) / (1 - rate) / 1000;
}
