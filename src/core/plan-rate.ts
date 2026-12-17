// How many percent points of an account's window one unit of turns costs (kb/guest-limits.md).
import type { Reading } from "./limit-history.ts";

/** A span must move the used percent at least this much: readings are whole points, often coarse. */
export const SPAN_MIN_POINTS = 5;
/** Spans needed before the rate is trusted over the share in the window. */
export const RATE_MIN_SPANS = 3;
/** Readings whose reset times are this close name the same window: a reported reset drifts a little. */
const SAME_WINDOW_MS = 10 * 60_000;

/** `perUnit`: percent points per unit. `spans`: how many spans the median rests on. */
export type Rate = { perUnit: number; spans: number };

/** Readings cut where the window reset: a later reset time, or a percent that fell. */
function windows(readings: Reading[]): Reading[][] {
  const out: Reading[][] = [];
  let current: Reading[] = [];
  for (const r of readings) {
    if (r.resetsAt === undefined) continue;
    const first = current[0];
    const last = current.at(-1);
    const same = first && last && Math.abs(r.resetsAt - first.resetsAt!) < SAME_WINDOW_MS && r.used >= last.used;
    if (!same && current.length) {
      out.push(current);
      current = [];
    }
    current.push(r);
  }
  if (current.length) out.push(current);
  return out;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * The median of points per unit over spans inside one window, each from a reading to the first
 * later one at least `SPAN_MIN_POINTS` higher, with the units the ledger counts between them. A
 * span that also holds spending outside wisp reads high, so the median, not the mean. A span with
 * no units at all is only that, and is left out. Undefined under `RATE_MIN_SPANS`.
 */
export function planRate(readings: Reading[], unitsBetween: (from: number, to: number) => number): Rate | undefined {
  const rates: number[] = [];
  for (const window of windows(readings)) {
    let start = window[0]!;
    for (const r of window.slice(1)) {
      if (r.used - start.used < SPAN_MIN_POINTS) continue;
      const units = unitsBetween(start.at, r.at);
      if (units > 0) rates.push((r.used - start.used) / units);
      start = r;
    }
  }
  if (rates.length < RATE_MIN_SPANS) return undefined;
  return { perUnit: median(rates), spans: rates.length };
}
