import { readFileSync } from "node:fs";
import { join } from "node:path";
import { replaceFile } from "../durable.ts";
import type { LimitWindow } from "../protocol.ts";

/** One kept used percent of a window, and when it was learned. */
export type Reading = { at: number; used: number; resetsAt?: number };

/** Readings kept per profile and window: enough for weeks of spans at a refresh every few minutes. */
export const READINGS_MAX = 400;

type Kept = Record<string, Record<string, Reading[]>>;

/**
 * Each change of a profile's used percent, in `<data>/limit-history.json`, so the core can tell
 * how many percent points its turns cost (plan-rate.ts). A reading equal to the last is not kept.
 */
export class LimitHistory {
  private readonly path: string;
  private kept: Kept = {};

  constructor(data: string) {
    this.path = join(data, "limit-history.json");
    try {
      const parsed = JSON.parse(readFileSync(this.path, "utf8")) as Kept;
      if (parsed && typeof parsed === "object") this.kept = parsed;
    } catch {
      // No file yet, or a broken one: the rate is learned again.
    }
  }

  add(profile: string, windows: LimitWindow[], at: number) {
    let changed = false;
    for (const w of windows) {
      if (!Number.isFinite(w.usedPercent)) continue;
      const byWindow = this.kept[profile] ?? {};
      this.kept[profile] = byWindow;
      const list = byWindow[w.name] ?? [];
      byWindow[w.name] = list;
      const last = list.at(-1);
      if (last && last.used === w.usedPercent && last.resetsAt === w.resetsAt) continue;
      if (last && at < last.at) continue;
      list.push({ at, used: w.usedPercent, ...(w.resetsAt !== undefined ? { resetsAt: w.resetsAt } : {}) });
      if (list.length > READINGS_MAX) list.splice(0, list.length - READINGS_MAX);
      changed = true;
    }
    if (!changed) return;
    try {
      replaceFile(this.path, JSON.stringify(this.kept));
    } catch {
      // Kept in memory: losing it at a restart only slows the rate down.
    }
  }

  readings(profile: string, window: string): Reading[] {
    return [...(this.kept[profile]?.[window] ?? [])];
  }
}
