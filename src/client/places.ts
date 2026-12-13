// Browser-safe: where sessions run, as both clients list them. A session runs in a folder on a
// computer: the one that runs Claude, or one that made a folder available to it.
import type { SessionInfo, WorkerInfo } from "../protocol.ts";

/** Where a new session goes: a folder on a computer. `worker` is absent for the computer that runs Claude. */
export type Place = { worker?: string; cwd: string };

export type Folder = { cwd: string; sessions: SessionInfo[] };

/**
 * One computer with its folders. `here`: the one this client runs on. `guest`: invited, it sees
 * only itself. `away`: it has sessions but is not connected now. `home`: its home folder, when known.
 */
export type Computer = { worker?: string; name: string; os?: string; home?: string; here: boolean; guest: boolean; away: boolean; folders: Folder[] };

export type PlacesInput = {
  /** The name of the computer that runs Claude. */
  core: string;
  /** Its home folder, "" when not told. */
  coreHome: string;
  /** The sessions to list, newest first. */
  sessions: SessionInfo[];
  /** The computers connected now, other than the one that runs Claude. */
  workers: WorkerInfo[];
  /** Those that left while the client was open. */
  gone?: WorkerInfo[];
  /** This device's id, to know which computer it is. */
  device?: string;
  /** This client runs on the computer that runs Claude. */
  local: boolean;
  /** The folder this client was opened in, on the computer that runs Claude, when it is that computer. */
  openCwd?: string;
  /** This device is a guest: it sees only its own computer. */
  guest: boolean;
  /** The device ids known to be guests. */
  guests?: ReadonlySet<string>;
  /** This machine's own home folder, for its own paths. */
  myHome?: string;
};

/** The computers to list, the one this client runs on first, each with its folders, sessions under them. */
export function computers(i: PlacesInput): Computer[] {
  const byWorker = new Map<string, Computer>();
  const known = [...i.workers.map((w) => ({ w, away: false })), ...(i.gone ?? []).filter((g) => !i.workers.some((w) => w.name === g.name)).map((w) => ({ w, away: true }))];
  const core: Computer = { name: i.core, home: i.coreHome || (i.local ? i.myHome : undefined), here: i.local, guest: false, away: false, folders: [] };
  for (const { w, away } of known) {
    const mine = w.device === i.device;
    byWorker.set(w.name, { worker: w.name, name: w.name, os: w.os, ...(mine && i.myHome ? { home: i.myHome } : {}), here: mine, guest: !!i.guests?.has(w.device), away, folders: away ? [] : [{ cwd: w.root, sessions: [] }] });
  }
  if (i.local && i.openCwd !== undefined) core.folders.push({ cwd: i.openCwd, sessions: [] });
  for (const s of i.sessions) {
    const at = s.worker === undefined ? core : (byWorker.get(s.worker) ?? byWorker.set(s.worker, { worker: s.worker, name: s.worker, here: false, guest: false, away: true, folders: [] }).get(s.worker)!);
    const folder = at.folders.find((f) => f.cwd === s.cwd) ?? (at.folders.push({ cwd: s.cwd, sessions: [] }), at.folders.at(-1)!);
    folder.sessions.push(s);
  }
  const others = [...byWorker.values()].sort((a, b) => Number(a.away) - Number(b.away) || a.name.localeCompare(b.name));
  const all = i.guest ? others.filter((c) => c.here || c.folders.some((f) => f.sessions.length)) : [core, ...others];
  return all.sort((a, b) => Number(b.here) - Number(a.here));
}

/** The computer a place is on, by its worker's name or the one that runs Claude. */
export const samePlace = (a: Place | undefined, b: Place | undefined) => !!a && !!b && (a.worker ?? "") === (b.worker ?? "") && a.cwd === b.cwd;

/**
 * A path as a person reads it: `~` for the home folder of the computer it is on, when known, and
 * cut from the left when it is longer than `width`, keeping the whole last folders that fit:
 * `…\Admin\Downloads`. A Windows path keeps its own separators.
 */
export function shortPath(path: string, home: string | undefined, width = Infinity): string {
  const windows = /^[a-zA-Z]:[\\/]|^\\\\/.test(path);
  let shown = path;
  if (home && (windows ? path.toLowerCase().startsWith(home.toLowerCase()) : path.startsWith(home))) {
    const rest = path.slice(home.length);
    if (rest === "" || /^[\\/]/.test(rest)) shown = `~${rest}`;
  }
  const chars = [...shown];
  if (chars.length <= width || width < 5) return shown;
  const parts = shown.split(/(?=[\\/])/);
  let tail = "";
  while (parts.length && [...tail].length + [...parts.at(-1)!].length <= width - 1) tail = parts.pop()! + tail;
  return `…${tail || chars.slice(chars.length - width + 1).join("")}`;
}

/**
 * A folder plainly too broad to make available whole: a home folder itself, a drive's root or `/`.
 * Undefined when it is fine.
 */
export function tooBroad(path: string, home: string): string | undefined {
  const p = path.replace(/[\\/]+$/, "");
  if (p === "" || /^[a-zA-Z]:$/.test(p)) return "it is a whole drive";
  if (home && p.toLowerCase() === home.replace(/[\\/]+$/, "").toLowerCase()) return "it is your whole home folder";
  return undefined;
}
