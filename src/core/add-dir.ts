import { statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute } from "node:path";
import { FOLDERS_MAX } from "../protocol.ts";
import { inside, lendProblem, realRoot } from "../worker/paths.ts";
import { WispError } from "./session.ts";

/**
 * A session's folders on the core's machine after adding `add` or taking back `remove`
 * (kb/add-dir.md). Real paths, so a link cannot lead the agent anywhere else later.
 */
export function nextFolders(
  current: string[],
  cwd: string,
  change: { add?: string; remove?: string },
  home = homedir(),
): string[] {
  if (change.remove !== undefined) {
    let real = change.remove;
    try {
      real = realRoot(change.remove);
    } catch {}
    const kept = current.filter((f) => f !== real && f !== change.remove);
    if (kept.length === current.length)
      throw new WispError("bad_request", `${change.remove} is not one of its folders`);
    return kept;
  }
  const path = change.add ?? "";
  if (!isAbsolute(path)) throw new WispError("bad_request", "a folder is an absolute path");
  let real: string;
  try {
    real = realRoot(path);
    if (!statSync(real).isDirectory()) throw new Error();
  } catch {
    throw new WispError("bad_request", `no folder ${path}`);
  }
  const broad = lendProblem(real, home);
  if (broad) throw new WispError("bad_request", `${real} is not added: ${broad}`);
  if (inside(realOr(cwd), real) || current.some((f) => inside(f, real))) {
    throw new WispError("bad_request", `${real} is in reach already`);
  }
  if (current.length >= FOLDERS_MAX) throw new WispError("bad_request", `at most ${FOLDERS_MAX} folders`);
  return [...current.filter((f) => !inside(real, f)), real];
}

function realOr(path: string): string {
  try {
    return realRoot(path);
  } catch {
    return path;
  }
}
