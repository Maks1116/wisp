// Browser-safe: what both clients need to start a session on a worker and say where one runs.
import type { WorkerInfo } from "../protocol.ts";

/** An OS as a person names it, from the worker's `process.platform`. */
export function osName(os: string): string {
  return ({ win32: "Windows", linux: "Linux", darwin: "macOS" } as Record<string, string>)[os] ?? os;
}

/** A path's parts, as the worker's own rules read it: Windows without case and with either slash. */
function parts(path: string, windows: boolean): string[] | undefined {
  const p = windows ? path.replace(/\//g, "\\") : path;
  const absolute = windows ? /^[a-zA-Z]:\\/.test(p) || p.startsWith("\\\\") : p.startsWith("/");
  if (!absolute) return undefined;
  const out: string[] = [];
  for (const part of p.split(windows ? "\\" : "/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") return undefined;
    out.push(windows ? part.toLowerCase() : part);
  }
  return out;
}

/**
 * Why `folder` cannot be a new session's folder on `worker`, or undefined: it must be absolute and
 * inside the worker's root, by the worker's own path rules. The core checks again.
 */
export function folderProblem(worker: WorkerInfo, folder: string): string | undefined {
  const windows = worker.os === "win32";
  const root = parts(worker.root, windows);
  const path = parts(folder.trim(), windows);
  if (!root || !path || path.length < root.length || root.some((p, i) => p !== path[i]))
    return `the folder must be inside ${worker.name}'s folder ${worker.root}, written as ${osName(worker.os)} writes paths`;
  return undefined;
}

/**
 * The workers after a `core_info`. It leaves `workers` out both when there are none and when this
 * device may not see them, so a list once seen stays a list, empty: an empty list means told.
 */
export const workersNow = (before: WorkerInfo[] | undefined, told: WorkerInfo[] | undefined, local = false) => told ?? (before || local ? [] : undefined);

/** Whether the session's worker `name` is away: only said when this client is told of workers at all. */
export const isAway = (workers: WorkerInfo[] | undefined, name: string) => !!workers && !workers.some((w) => w.name === name);

/** How a session's place reads: `box  Windows`, or the name alone when the OS is not known. */
export const whereRuns = (name: string, os?: string) => (os ? `${name}  ${osName(os)}` : name);
