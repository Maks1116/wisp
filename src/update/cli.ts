// `wisp update` and `wisp changelog`.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { clientFolder } from "../client/identity.ts";
import { compiledWords, type Run, updateSource } from "./apply.ts";
import { CHANGELOG } from "./changelog.ts";
import { checkUpdate, updateSettings, updateWords } from "./check.ts";
import { type Commit, thisCommit } from "./commit.ts";

type Io = { out(line: string): void; err(line: string): void };

const stdio: Io = {
  out: (line) => process.stdout.write(`${line}\n`),
  err: (line) => process.stderr.write(`${line}\n`),
};

type Opts = { commit?: Commit; folder?: string; socket?: string; fetch?: typeof fetch; exec?: Run; io?: Io };

/** The words after an update: reopen, and restart the core here if one runs. */
export function afterUpdate(lines: string[], ok: boolean, socket: string | undefined): string[] {
  const restart = ok && lines[0]?.startsWith("updated") && socket && existsSync(socket);
  return restart ? [...lines, "wisp restart - restart the core on this computer"] : lines;
}

export async function updateCommand(o: Opts = {}): Promise<number> {
  const io = o.io ?? stdio;
  const commit = o.commit ?? thisCommit();
  const folder = o.folder ?? clientFolder();
  const { repo } = updateSettings(join(folder, "config.toml"));
  if (commit?.source) {
    const done = await updateSource(commit.source, o.exec);
    for (const line of afterUpdate(done.lines, done.ok, o.socket)) (done.ok ? io.out : io.err)(line);
    return done.ok ? 0 : 1;
  }
  const update = commit
    ? await checkUpdate({ sha: commit.sha, repo, cache: join(folder, "update.json"), fetch: o.fetch })
    : undefined;
  for (const line of compiledWords(repo, updateWords(update))) io.out(line);
  return 0;
}

export function changelogCommand(io: Io = stdio): number {
  io.out(CHANGELOG.trimEnd());
  return 0;
}
