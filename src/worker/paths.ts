import { lstatSync, realpathSync } from "node:fs";
import { basename, dirname, posix, resolve, win32 } from "node:path";

/** A tool that could not do what it was asked. Its message is what the agent reads. */
export class WorkFailure extends Error {}

/** The most text any tool gives back, in characters. */
export const OUTPUT_MAX = 50_000;

/** `text` cut to `max` characters, saying so when it was cut. */
export function capped(text: string, max = OUTPUT_MAX): string {
  return text.length > max ? `${text.slice(0, max)}\n[cut at ${max} characters]` : text;
}

/**
 * Whether `path`, already real, is `root` or inside it, compared as the platform compares paths:
 * on Windows without regard to case, across `\` and `/`, and never across drives.
 */
export function inside(root: string, path: string, platform: string = process.platform): boolean {
  const p = platform === "win32" ? win32 : posix;
  const rel = p.relative(root, path);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${p.sep}`) && !p.isAbsolute(rel));
}

/** Links resolved: on Windows the native call, which also resolves junctions and gives the real case. */
const real = (path: string) => (process.platform === "win32" ? realpathSync.native(path) : realpathSync(path));

/**
 * The real path `path` names, relative to `cwd`, which must stay inside `root` once every link is
 * resolved. A path that does not exist yet is judged by its nearest existing folder, so a file can
 * be written but no link leads out. `root` is real already (see `realRoot`).
 */
export function confine(root: string, cwd: string, path: unknown): string {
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
  if (!inside(root, found)) throw new WorkFailure(`${path} is outside the worker's root ${root}: refused`);
  return found;
}

function present(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/** The root with every link resolved. Throws when it does not exist. */
export function realRoot(root: string): string {
  return real(resolve(root));
}
