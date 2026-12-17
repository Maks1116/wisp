import { afterEach, expect, test } from "bun:test";
import { planEstimates } from "../src/core/allowance.ts";
import { GuestAccounts } from "../src/core/guest-accounts.ts";
import { GuestLimits } from "../src/core/guest-limits.ts";
import { guestPlan } from "../src/core/guest-plan.ts";
import type { Reading } from "../src/core/limit-history.ts";
import { LimitHistory } from "../src/core/limit-history.ts";
import { planRate, RATE_MIN_SPANS } from "../src/core/plan-rate.ts";
import { FALLBACK_RATIOS, FIT_MIN_TURNS, learnWeights } from "../src/core/token-weights.ts";
import type { LedgerEntry } from "../src/core/usage-ledger.ts";
import { tempDir } from "./support/harness.ts";

let dir: ReturnType<typeof tempDir> | undefined;
afterEach(() => {
  dir?.[Symbol.dispose]();
  dir = undefined;
});

const HOUR = 3_600_000;
const PRICE = { input: 3e-6, output: 15e-6, cacheRead: 0.3e-6, cacheWrite: 3.75e-6 };

function turn(over: Partial<LedgerEntry>): LedgerEntry {
  return {
    at: 0,
    name: "val",
    profile: "a",
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    durationMs: 1,
    session: "s",
    ...over,
  };
}

/** A turn of model `m` priced at `PRICE`, its shape varied by `i`. */
function priced(i: number, model = "m"): LedgerEntry {
  const t = {
    input: 50 + ((i * 37) % 400),
    output: 200 + ((i * 91) % 3000),
    cacheRead: 10_000 + ((i * 7919) % 90_000),
    cacheWrite: (i * 131) % 5000,
  };
  const costUsd =
    t.input * PRICE.input + t.output * PRICE.output + t.cacheRead * PRICE.cacheRead + t.cacheWrite * PRICE.cacheWrite;
  return turn({ ...t, model, costUsd });
}

test("a model's weights are fitted from turns with a cost once there are enough of them", () => {
  const weights = learnWeights(Array.from({ length: FIT_MIN_TURNS + 5 }, (_, i) => priced(i)))("m");
  expect(weights.input / PRICE.input).toBeCloseTo(1, 3);
  expect(weights.output / PRICE.output).toBeCloseTo(1, 3);
  expect(weights.cacheRead / PRICE.cacheRead).toBeCloseTo(1, 3);
  expect(weights.cacheWrite / PRICE.cacheWrite).toBeCloseTo(1, 3);
  // Never seen in a turn: it keeps its usual ratio to input.
  expect(weights.subagents).toBeCloseTo(weights.input * FALLBACK_RATIOS.subagents);
});

test("with few turns a model weighs by the usual ratios scaled to its cost, an unpriced one by all turns", () => {
  const few = [priced(1), priced(2)];
  const cost = few.reduce((s, e) => s + e.costUsd!, 0);
  const plain = few.reduce(
    (s, e) =>
      s +
      e.input * FALLBACK_RATIOS.input +
      e.output * FALLBACK_RATIOS.output +
      e.cacheRead * FALLBACK_RATIOS.cacheRead +
      e.cacheWrite * FALLBACK_RATIOS.cacheWrite,
    0,
  );
  const weights = learnWeights(few);
  expect(weights("m").output).toBeCloseTo((FALLBACK_RATIOS.output * cost) / plain, 12);
  expect(weights("unpriced")).toEqual(weights("m"));
  expect(learnWeights([turn({ input: 5 })])("m")).toEqual(FALLBACK_RATIOS);
});

/** Readings of one five hour window, `points` apart, an hour apart, starting at `from`. */
function readings(from: number, points: number[], resetsAt = from + 5 * HOUR): Reading[] {
  return points.map((used, i) => ({ at: from + i * HOUR, used, resetsAt }));
}

test("the rate is the median over clean spans, and a span with spending outside wisp does not move it", () => {
  const units = () => 100;
  const clean = planRate(readings(0, [0, 5, 10, 15, 20]), units)!;
  expect(clean).toEqual({ perUnit: 0.05, spans: 4 });
  // The third hour also spent 25 points outside wisp: that span reads six times high.
  const polluted = planRate(readings(0, [0, 5, 10, 40, 45, 50]), units)!;
  expect(polluted).toEqual({ perUnit: 0.05, spans: 5 });
  // Moves under the span's minimum are joined to the next reading.
  expect(planRate(readings(0, [0, 2, 5, 7, 10, 12, 15]), units)).toEqual({ perUnit: 0.05, spans: 3 });
});

test("a span never crosses a reset, and too few spans give no rate", () => {
  const asked: [number, number][] = [];
  const units = (from: number, to: number) => {
    asked.push([from, to]);
    return 100;
  };
  const first = readings(0, [80, 85]);
  const second = readings(5 * HOUR, [0, 5], 10 * HOUR);
  const rate = planRate([...first, ...second], units);
  expect(rate).toBeUndefined();
  expect(asked).toEqual([
    [0, HOUR],
    [5 * HOUR, 6 * HOUR],
  ]);
  // A percent that fell is a new window even when the reset time looks the same.
  asked.length = 0;
  planRate(readings(0, [30, 35, 2, 7]), units);
  expect(asked).toEqual([
    [0, HOUR],
    [2 * HOUR, 3 * HOUR],
  ]);
  expect(RATE_MIN_SPANS).toBe(3);
});

test("before enough spans the estimate is the share of the window's units, after them the rate", () => {
  const now = 10 * HOUR;
  const entries = [turn({ at: now - HOUR, input: 300 }), turn({ at: now - HOUR, input: 100, device: "g" })];
  const kept = { windows: [{ name: "five_hour", usedPercent: 40, resetsAt: now + HOUR }], at: now };
  let history: Reading[] = readings(0, [0, 5, 10]);
  const spanTurns = [0.5, 1.5, 2.5, 3.5].map((h) => turn({ at: h * HOUR, input: 100 }));
  const plan = planEstimates({
    entries: () => [...spanTurns, ...entries],
    since: () => [],
    readings: () => history,
    kept: () => kept,
    now: () => now,
  });
  expect(plan.estimate("a", "five_hour", 100, 400)).toEqual({ used: 10 });
  history = readings(0, [0, 5, 10, 15]);
  expect(plan.estimate("a", "five_hour", 100, 400)).toEqual({ used: 5, spans: 3 });
});

test("the pool is split evenly among the limited devices that can use the account, and an override stands alone", () => {
  dir = tempDir();
  const g = (c: string) => c.repeat(24);
  const limits = new GuestLimits(dir.path);
  const accounts = new GuestAccounts(dir.path);
  const guests: { id: string; reach: "all" | "own" }[] = [{ id: g("a"), reach: "own" }];
  limits.set({ rule: { pool: { seven_day: 40 } } });
  const plan = guestPlan({
    ledger: () => undefined,
    limits: () => [],
    readings: () => [],
    guestLimits: limits,
    guestAccounts: accounts,
    limitedDevices: () => guests,
    defaultProfile: () => "a",
  });
  expect(plan.allowance(g("a"), "a", "seven_day")).toBe(40);
  guests.push({ id: g("b"), reach: "own" });
  expect(plan.allowance(g("a"), "a", "seven_day")).toBe(20);
  // A guest whose list leaves the account out does not share it.
  accounts.set(g("b"), ["b"], ["a", "b"]);
  expect(plan.allowance(g("a"), "a", "seven_day")).toBe(40);
  expect(plan.allowance(g("b"), "b", "seven_day")).toBe(40);
  // A limited device of full access may pick any account, so it shares every one.
  guests.push({ id: g("c"), reach: "all" });
  expect(plan.allowance(g("a"), "a", "seven_day")).toBe(20);
  expect(plan.allowance(g("b"), "b", "seven_day")).toBe(20);
  expect(plan.allowance(g("c"), "b", "seven_day")).toBe(20);
  limits.set({ device: g("a"), rule: { allowance: { seven_day: 15 } } });
  expect(plan.allowance(g("a"), "a", "seven_day")).toBe(15);
  expect(plan.allowance(g("a"), "a", "five_hour")).toBeUndefined();
});

test("readings are kept when the percent moves, and not again when it holds", () => {
  dir = tempDir();
  const history = new LimitHistory(dir.path);
  const w = (used: number) => [{ name: "five_hour", usedPercent: used, resetsAt: 5 * HOUR }];
  history.add("a", w(10), 1);
  history.add("a", w(10), 2);
  history.add("a", w(12), 3);
  expect(new LimitHistory(dir.path).readings("a", "five_hour")).toEqual([
    { at: 1, used: 10, resetsAt: 5 * HOUR },
    { at: 3, used: 12, resetsAt: 5 * HOUR },
  ]);
});
