import { lstatSync, realpathSync } from "node:fs";
import { basename, dirname, posix, resolve, win32 } from "node:path";

/** A tool that could not do what it was asked. Its message is what the agent reads. */
export class WorkFailure extends Error {}

/** The most text any tool gives back, in characters. */
export const OUTPUT_MAX = 50_000;

export function capped(text: string, max = OUTPUT_MAX): string {
  return text.length > max ? `${text.slice(0, max)}\n[cut at ${max} characters]` : text;
}

/** Whether `path`, already real, is `root` or inside it, compared as the platform compares paths. */
export function inside(root: string, path: string, platform: string = process.platform): boolean {
  const p = platform === "win32" ? win32 : posix;
  const rel = p.relative(root, path);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${p.sep}`) && !p.isAbsolute(rel));
}

/** On Windows the native call, which also resolves junctions and gives the real case. */
const real = (path: string) => (process.platform === "win32" ? realpathSync.native(path) : realpathSync(path));

/** Where the person at a computer lends another folder, as an out-of-folder refusal names it. */
export const ADD_DIR = "/add-dir";

/**
 * The real path `path` names from `cwd`, refused unless inside `root`, which is real already. Given
 * every folder lent, the first is the session's and the path may be inside any (kb/add-dir.md).
 */
export function confine(root: string | readonly string[], cwd: string, path: unknown): string {
  const roots = typeof root === "string" ? [root] : root;
  if (typeof path !== "string" || path === "") throw new WorkFailure("a path is needed");
  if (path.includes("\0")) throw new WorkFailure("a path cannot hold a NUL character");
  const wanted = resolve(cwd, path);
  let existing = wanted;
  const rest: string[] = [];
  // lstat, not exists: a link whose target is missing is there, and must not be written through.
  while (!present(existing)) {
    const up = dirname(existing);
    if (up === existing) break;
    rest.unshift(basename(existing));
    existing = up;
  }
  let found: string;
  try {
    found = resolve(real(existing), ...rest);
  } catch {
    throw new WorkFailure(`${path} cannot be resolved`);
  }
  if (roots.some((r) => inside(r, found))) return found;
  if (roots.length === 1) {
    throw new WorkFailure(
      `${path} is outside the shared folder ${roots[0]}: refused. The person at this computer can lend its folder with ${ADD_DIR} PATH there.`,
    );
  }
  throw new WorkFailure(
    `${path} is outside the folders this computer lends (${roots.join(", ")}): refused. The person at this computer can lend another with ${ADD_DIR} PATH there.`,
  );
}

/**
 * Why `path`, real already, may not be lent: a drive or the root, the home folder or a folder that
 * holds it. Undefined when it may.
 */
export function lendProblem(path: string, home: string, platform: string = process.platform): string | undefined {
  const p = platform === "win32" ? win32 : posix;
  if (p.dirname(path) === path) return "it is a whole drive";
  if (!home) return undefined;
  let realHome = home;
  try {
    realHome = real(home);
  } catch {}
  if (inside(path, realHome, platform)) {
    return path === realHome || p.relative(path, realHome) === ""
      ? "it is the whole home folder"
      : "it holds the home folder";
  }
  return undefined;
}

function present(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/** Why `name` cannot be a new folder inside another, or undefined. `\\` divides folders on Windows only. */
export function folderNameProblem(name: unknown, windows = process.platform === "win32"): string | undefined {
  if (typeof name !== "string" || name.trim() === "") return "a folder needs a name";
  if (name.length > 1024) return "that name is too long";
  if (/[\x00-\x1f\x7f]/.test(name)) return "a name cannot hold control characters";
  if (posix.isAbsolute(name) || win32.isAbsolute(name) || /^[a-zA-Z]:/.test(name)) {
    return "give a name inside the folder, not a whole path";
  }
  if (name.split(windows ? /[\\/]/ : /\//).includes("..")) return "a name cannot go up with ..";
  return undefined;
}

/** Throws when it does not exist. */
export function realRoot(root: string): string {
  return real(resolve(root));
}
