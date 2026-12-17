// Which commit this wisp is: asked of git in its own checkout, or written in by the build.
import { existsSync } from "node:fs";
import { join } from "node:path";

/** `source`: a git checkout wisp runs from, which `wisp update` can pull. */
export type Commit = { sha: string; date: string; source?: string };

declare const WISP_COMMIT: string | undefined;
declare const WISP_COMMIT_DATE: string | undefined;

/** The folder above `src/`, where a checkout keeps `.git`. */
export const SOURCE_ROOT = join(import.meta.dir, "..", "..");

/** The commit of a checkout at `root`, or undefined when it is not one or git is missing. */
export function commitOf(root: string): Commit | undefined {
  if (!existsSync(join(root, ".git"))) return undefined;
  try {
    const got = Bun.spawnSync(["git", "-C", root, "log", "-1", "--format=%H %cI"], {
      stdin: "ignore",
      stderr: "ignore",
    });
    const [sha, date] = got.stdout.toString().trim().split(" ");
    if (got.exitCode !== 0 || !sha || !/^[0-9a-f]{40}$/.test(sha)) return undefined;
    return { sha, date: date ?? "", source: root };
  } catch {
    return undefined;
  }
}

let mine: Commit | null | undefined;

/** This wisp's commit, asked once. A compiled wisp has no checkout: tools/build-windows.ts writes it in. */
export function thisCommit(): Commit | undefined {
  if (typeof WISP_COMMIT === "string")
    return WISP_COMMIT
      ? { sha: WISP_COMMIT, date: typeof WISP_COMMIT_DATE === "string" ? WISP_COMMIT_DATE : "" }
      : undefined;
  if (mine === undefined) mine = commitOf(SOURCE_ROOT) ?? null;
  return mine ?? undefined;
}

/** `2026-12-14  d7abc37`: the commit's day and short id. */
export function commitLine(commit: Commit): string {
  return [commit.date.slice(0, 10), commit.sha.slice(0, 7)].filter(Boolean).join("  ");
}
