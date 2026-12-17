// `wisp update`: a checkout pulls main, a compiled wisp only says where the new one is.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** A command's exit code and output, run in `cwd`. Tests give their own. */
export type Run = (cmd: string[], cwd: string) => Promise<{ code: number; out: string }>;

export const run: Run = async (cmd, cwd) => {
  try {
    const got = Bun.spawn(cmd, { cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    const [out, err, code] = await Promise.all([
      new Response(got.stdout).text(),
      new Response(got.stderr).text(),
      got.exited,
    ]);
    return { code, out: `${out}${err}`.trim() };
  } catch (error) {
    return { code: 1, out: (error as Error).message };
  }
};

const lockOf = (root: string) => {
  const path = join(root, "bun.lock");
  return existsSync(path) ? readFileSync(path, "utf8") : "";
};

type Pulled = { ok: false; lines: string[] } | { ok: true; moved: boolean; lines: string[] };

/**
 * Pulls main into the checkout at `root` when it is clean and on main, then installs packages when
 * the lockfile changed. `lines` says each step done in a few words.
 */
export async function pullMain(root: string, exec: Run = run): Promise<Pulled> {
  const no = (why: string): Pulled => ({ ok: false, lines: [`not updated: ${why}`] });
  const branch = await exec(["git", "rev-parse", "--abbrev-ref", "HEAD"], root);
  if (branch.code !== 0) return no("git could not read this folder");
  if (branch.out !== "main") return no(`on branch ${branch.out}, not main`);
  const status = await exec(["git", "status", "--porcelain"], root);
  if (status.code !== 0) return no("git could not read this folder");
  if (status.out) return no("this folder has local changes");
  const lock = lockOf(root);
  const before = (await exec(["git", "rev-parse", "HEAD"], root)).out;
  const pulled = await exec(["git", "pull", "--ff-only"], root);
  if (pulled.code !== 0) return no(pulled.out.split("\n").at(-1) || "git pull failed");
  const after = (await exec(["git", "rev-parse", "HEAD"], root)).out;
  if (before === after) return { ok: true, moved: false, lines: [] };
  if (lockOf(root) === lock) return { ok: true, moved: true, lines: ["pulled"] };
  const installed = await exec(["bun", "install", "--frozen-lockfile"], root);
  if (installed.code !== 0) return { ok: false, lines: ["pulled, but bun install failed", installed.out] };
  return { ok: true, moved: true, lines: ["pulled", "packages installed"] };
}

/** Updates the checkout wisp runs from. Never restarts anything: a restart ends running turns. */
export async function updateSource(root: string, exec: Run = run): Promise<{ ok: boolean; lines: string[] }> {
  const pulled = await pullMain(root, exec);
  if (!pulled.ok) return pulled;
  if (!pulled.moved) return { ok: true, lines: ["already up to date"] };
  return { ok: true, lines: ["updated: reopen wisp to use it"] };
}

/** What a compiled wisp says: it cannot replace itself. */
export function compiledWords(repo: string, behind: string | undefined, platform = process.platform): string[] {
  return [
    behind ? `${behind} on main` : "this is a built wisp",
    `source: https://github.com/${repo}`,
    platform === "win32" ? "build it there with bun run build:windows" : "bun run build:linux, then dist/wisp install",
  ];
}
