// A guest's share of an account in percent points: what it used by estimate, and what it is allowed
// (kb/guest-limits.md). Units come from token-weights.ts, the rate from plan-rate.ts.
import type { LimitValues, LimitWindow } from "../protocol.ts";
import type { Reading } from "./limit-history.ts";
import { planRate, type Rate } from "./plan-rate.ts";
import { learnWeights, type TokenCount, units } from "./token-weights.ts";
import type { LedgerEntry } from "./usage-ledger.ts";
import { WINDOWS, windowSince } from "./usage-stats.ts";

/** A guest's turn is stopped midway once its estimate passes the allowance by this part of it. */
export const OVERRUN_MARGIN = 0.25;

export type EstimateDeps = {
  entries(): readonly LedgerEntry[];
  /** One person's entries on an account from `since` on, oldest first. `undefined`: the core's machine. */
  since(device: string | undefined, profile: string, since: number): LedgerEntry[];
  readings(profile: string, window: string): Reading[];
  kept(profile: string): { windows: LimitWindow[]; at?: number } | undefined;
  now(): number;
};

/** `used`: percent points by estimate. `spans`: what the rate rests on, absent when it came from the share. */
export type Estimate = { used: number; spans?: number };

export function planEstimates(d: EstimateDeps) {
  let weighed = -1;
  let weights = learnWeights([]);
  const rates = new Map<string, { stamp: string; rate: Rate | undefined }>();
  const weightsNow = () => {
    const n = d.entries().length;
    if (n !== weighed) {
      weights = learnWeights(d.entries());
      weighed = n;
      rates.clear();
    }
    return weights;
  };
  const unitsOf = (e: TokenCount & { model?: string }) => units(e, weightsNow()(e.model));
  /** Units every person spent on `profile` from `since` on, or after `since` up to `until`. */
  const allSince = (profile: string, since: number, until?: number) => {
    let sum = 0;
    const all = d.entries();
    for (let i = all.length - 1; i >= 0 && all[i]!.at >= since; i--) {
      const e = all[i]!;
      if (e.profile !== profile) continue;
      if (until === undefined || (e.at > since && e.at <= until)) sum += unitsOf(e);
    }
    return sum;
  };
  const rate = (profile: string, window: string): Rate | undefined => {
    weightsNow();
    const readings = d.readings(profile, window);
    const stamp = `${d.entries().length}:${readings.length}`;
    const key = `${profile}\n${window}`;
    const known = rates.get(key);
    if (known?.stamp === stamp) return known.rate;
    const found = planRate(readings, (from, to) => allSince(profile, from, to));
    rates.set(key, { stamp, rate: found });
    return found;
  };
  /** The window as it runs now: since when, and its kept reading while that window lasts. */
  const windowNow = (profile: string, name: string) => {
    const now = d.now();
    const known = d.kept(profile)?.windows.find((w) => w.name === name);
    const kept = known?.resetsAt !== undefined && known.resetsAt > now ? known : undefined;
    return { since: windowSince(name, known, now), kept };
  };
  /** Percent points of `profile`'s window `name` for `mine` units of the `all` units in it. */
  const estimate = (profile: string, name: string, mine: number, all: number): Estimate | undefined => {
    const r = rate(profile, name);
    if (r) return { used: mine * r.perUnit, spans: r.spans };
    const { kept } = windowNow(profile, name);
    if (!kept || all <= 0) return undefined;
    return { used: (mine / all) * kept.usedPercent };
  };
  return {
    unitsOf,
    rate,
    windowNow,
    estimate,
    allSince,
    since: d.since,
    weights: (model?: string) => weightsNow()(model),
  };
}

export type PlanEstimates = ReturnType<typeof planEstimates>;

/**
 * Where a guest stands in each window of an account: its allowance, its estimate with `extra`
 * units of a running turn, and when it frees up. Windows with no allowance or no estimate are left out.
 */
export function standing(
  plan: PlanEstimates,
  device: string,
  profile: string,
  allowance: (window: keyof LimitValues) => number | undefined,
  extra = 0,
): { name: string; allowance: number; used: number; resetsAt?: number }[] {
  const out: { name: string; allowance: number; used: number; resetsAt?: number }[] = [];
  for (const name of Object.keys(WINDOWS) as (keyof LimitValues)[]) {
    const allowed = allowance(name);
    if (allowed === undefined) continue;
    const { since, kept } = plan.windowNow(profile, name);
    const mine = plan.since(device, profile, since);
    const units = mine.reduce((s, e) => s + plan.unitsOf(e), 0) + extra;
    const all = plan.allSince(profile, since) + extra;
    const e = plan.estimate(profile, name, units, all);
    if (!e) continue;
    let resetsAt = kept?.resetsAt;
    const r = plan.rate(profile, name);
    if (resetsAt === undefined && r) {
      // A rolling window frees up as its oldest turns leave it.
      let used = e.used;
      for (const entry of mine) {
        used -= plan.unitsOf(entry) * r.perUnit;
        if (used < allowed) {
          resetsAt = entry.at + WINDOWS[name]!;
          break;
        }
      }
    }
    out.push({ name, allowance: allowed, used: e.used, ...(resetsAt !== undefined ? { resetsAt } : {}) });
  }
  return out;
}
