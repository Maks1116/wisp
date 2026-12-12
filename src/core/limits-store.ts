import { readFileSync } from "node:fs";
import { join } from "node:path";
import { replaceFile } from "../durable.ts";
import type { LimitWindow } from "../protocol.ts";

export type KeptLimits = { backend: string; profile: string; windows: LimitWindow[] };

const key = (backend: string, profile: string) => JSON.stringify([backend, profile]);

/**
 * The latest plan limits per backend and profile, kept in `<data>/limits.json` so a restarted
 * core shows them before the first turn. A window whose reset time has passed says nothing
 * true any more and is left out when read. A file that cannot be read counts as empty.
 */
export function limitsStore(data: string, now: () => number = Date.now) {
  const path = join(data, "limits.json");
  const kept = new Map<string, KeptLimits>();
  try {
    for (const entry of JSON.parse(readFileSync(path, "utf8")) as unknown[]) {
      const e = entry as Partial<KeptLimits>;
      if (typeof e?.backend !== "string" || typeof e.profile !== "string" || !Array.isArray(e.windows)) continue;
      const windows = e.windows.filter(
        (w) =>
          w &&
          typeof w.name === "string" &&
          typeof w.usedPercent === "number" &&
          (w.resetsAt === undefined || (typeof w.resetsAt === "number" && w.resetsAt > now())),
      );
      if (windows.length) kept.set(key(e.backend, e.profile), { backend: e.backend, profile: e.profile, windows });
    }
  } catch {
    // No file yet, or one that cannot be read: nothing is known.
  }
  return {
    all: () => [...kept.values()],
    /** Takes a new list. False when it equals what is kept, so nothing is written or broadcast. */
    set(backend: string, profile: string, windows: LimitWindow[]): boolean {
      const k = key(backend, profile);
      if (JSON.stringify(kept.get(k)?.windows) === JSON.stringify(windows)) return false;
      kept.set(k, { backend, profile, windows });
      try {
        replaceFile(path, JSON.stringify([...kept.values()]));
      } catch {
        // The limits are still shown from memory. Losing them at a restart is not worth a failed turn.
      }
      return true;
    },
  };
}
