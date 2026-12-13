// Browser-safe: the web client imports this too.
import type { WorkerInfo } from "../protocol.ts";

export function osName(os: string): string {
  return ({ win32: "Windows", linux: "Linux", darwin: "macOS" } as Record<string, string>)[os] ?? os;
}

/** Windows paths without case and with either slash. */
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

export function folderProblem(worker: WorkerInfo, folder: string): string | undefined {
  const windows = worker.os === "win32";
  const root = parts(worker.root, windows);
  const path = parts(folder.trim(), windows);
  if (!root || !path || path.length < root.length || root.some((p, i) => p !== path[i]))
    return `the folder must be inside ${worker.name}'s folder ${worker.root}, written as ${osName(worker.os)} writes paths`;
  return undefined;
}

/** A list once seen stays a list, since `core_info` leaves `workers` out when there are none. */
export const workersNow = (before: WorkerInfo[] | undefined, told: WorkerInfo[] | undefined, local = false) =>
  told ?? (before || local ? [] : undefined);

/** Only said when this client is told of workers at all. */
export const isAway = (workers: WorkerInfo[] | undefined, name: string) =>
  !!workers && !workers.some((w) => w.name === name);

export const whereRuns = (name: string, os?: string) => (os ? `${name}  ${osName(os)}` : name);
