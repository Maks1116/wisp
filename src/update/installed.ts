// An installed wisp updates from the checkout it was built in (kb/update-apply.md).
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { pullMain, pullRelease, type Run, run } from "./apply.ts";

/** Where `wisp install` put the program, and the checkout whose `dist/wisp` it copied. */
export type InstallRecord = { source: string; path: string };

const recordFile = (folder: string) => join(folder, "install.json");

/** The checkout that built the program at `program`: its folder holds `dist/` and is a git checkout of wisp. */
export function checkoutOf(program: string): string | undefined {
  if (basename(dirname(program)) !== "dist") return undefined;
  const root = dirname(dirname(program));
  try {
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { name?: unknown };
    return existsSync(join(root, ".git")) && pkg.name === "wisp" ? root : undefined;
  } catch {
    return undefined;
  }
}

/** Keeps where the install went and what built it. A program from no checkout keeps nothing. */
export function recordInstall(folder: string, program: string, path: string) {
  const source = checkoutOf(program);
  try {
    if (!source) return rmSync(recordFile(folder), { force: true });
    mkdirSync(folder, { recursive: true });
    writeFileSync(recordFile(folder), JSON.stringify({ source, path } satisfies InstallRecord));
  } catch {
    // Without a record `wisp update` says how to update by hand, as before.
  }
}

/** The record, when its checkout still exists. */
export function installRecord(folder: string): InstallRecord | undefined {
  try {
    const r = JSON.parse(readFileSync(recordFile(folder), "utf8")) as Partial<InstallRecord>;
    if (typeof r.source !== "string" || typeof r.path !== "string") return undefined;
    return existsSync(join(r.source, ".git")) ? { source: r.source, path: r.path } : undefined;
  } catch {
    return undefined;
  }
}

type Steps = {
  exec?: Run;
  /** Puts the built program in place, as `wisp install` does. */
  put(from: string, dir: string): void;
  which?: (name: string) => string | null;
  /** Following releases: the newer release to build, if there is one. */
  release?: { version: string | undefined };
};

/**
 * Pulls the checkout, builds it unless the program is already its commit, and installs the build
 * over the recorded path. Stops at the first failure with its output. The installed program is
 * replaced only after a build that succeeded.
 */
export async function updateInstalled(
  record: InstallRecord,
  sha: string | undefined,
  steps: Steps,
): Promise<{ ok: boolean; lines: string[] }> {
  const exec = steps.exec ?? run;
  if (!(steps.which ?? Bun.which)("bun")) return { ok: false, lines: ["not updated: bun is not on PATH"] };
  const pulled = steps.release
    ? await pullRelease(record.source, steps.release.version, exec)
    : await pullMain(record.source, exec);
  if (!pulled.ok) return pulled;
  const head = (await exec(["git", "rev-parse", "HEAD"], record.source)).out;
  if (head === sha) return { ok: true, lines: [...pulled.lines, "already up to date"] };
  const built = await exec(["bun", "run", "build:linux"], record.source);
  if (built.code !== 0) return { ok: false, lines: [...pulled.lines, "the build failed", built.out] };
  try {
    steps.put(join(record.source, "dist", "wisp"), dirname(record.path));
  } catch (error) {
    return { ok: false, lines: [...pulled.lines, "built", `not installed: ${(error as Error).message}`] };
  }
  return { ok: true, lines: [...pulled.lines, "built", `installed ${record.path}`, "updated: reopen wisp to use it"] };
}
