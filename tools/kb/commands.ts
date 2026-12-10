import { existsSync, statSync } from "node:fs";
import { relative, resolve, sep } from "node:path";
import { loadEntries, splitAnchor, type Entry } from "./entries.ts";
import { isSourceFile, symbolsOf } from "./symbols.ts";

export type Context = { root: string; cwd: string; color: boolean };
export type Result = { out: string; err: string; code: number };

const ok = (out: string): Result => ({ out, err: "", code: 0 });
const fail = (err: string): Result => ({ out: "", err, code: 1 });

const style = (on: boolean) => ({
  bold: (s: string) => (on ? `\x1b[1m${s}\x1b[22m` : s),
  dim: (s: string) => (on ? `\x1b[2m${s}\x1b[22m` : s),
});

export async function list(ctx: Context): Promise<Result> {
  const entries = await loadEntries(ctx.root);
  const width = Math.max(0, ...entries.map((e) => e.id.length));
  return ok(entries.map((e) => `${e.id.padEnd(width)}  ${e.date}  ${e.title}`).join("\n"));
}

export async function find(ctx: Context, words: string[]): Promise<Result> {
  if (words.length === 0) return fail("usage: kb find <words...>");
  const s = style(ctx.color);
  const wanted = words.map((w) => w.toLowerCase());
  const hits = (await loadEntries(ctx.root)).filter((e) => {
    const text = `${e.id}\n${e.title}\n${e.body}`.toLowerCase();
    return wanted.every((w) => text.includes(w));
  });
  if (hits.length === 0) return ok(`no entry matches: ${words.join(" ")}`);
  return ok(hits.map((e) => `${s.bold(e.title)}\n${s.dim(`${e.id}  ${e.anchors.join(", ")}`)}`).join("\n\n"));
}

export async function check(ctx: Context): Promise<Result> {
  const entries = await loadEntries(ctx.root);
  const problems: string[] = [];
  for (const e of entries) {
    const found = [...e.problems, ...(await anchorProblems(ctx.root, e))];
    problems.push(...found.map((p) => `kb/${e.id}.md: ${p}`));
  }
  if (problems.length > 0) return { out: "", err: problems.join("\n"), code: 1 };
  return ok(`kb: ${entries.length} entries, all anchors resolve`);
}

async function anchorProblems(root: string, entry: Entry): Promise<string[]> {
  const problems: string[] = [];
  for (const anchor of entry.anchors) {
    const { file, name } = splitAnchor(anchor);
    const path = resolve(root, file);
    if (!existsSync(path) || !statSync(path).isFile()) {
      problems.push(`anchor ${anchor}: file does not exist`);
    } else if (name !== undefined && !isSourceFile(file)) {
      problems.push(`anchor ${anchor}: symbols can only be anchored in TypeScript files`);
    } else if (name !== undefined && !(await symbolsOf(path)).some((s) => s.name === name)) {
      problems.push(`anchor ${anchor}: no symbol ${name} in ${file}`);
    }
  }
  return problems;
}

export async function why(ctx: Context, target: string | undefined): Promise<Result> {
  if (!target) return fail("usage: kb why <file>[:<line>]");
  const match = /^(.*):(\d+)$/.exec(target);
  const given = match ? match[1]! : target;
  const line = match ? Number(match[2]) : undefined;
  const path = locate(ctx, given);
  if (!path) return fail(`${given}: no such file`);
  const file = relative(ctx.root, path).split(sep).join("/");

  const lineCount = (await Bun.file(path).text()).replace(/\n$/, "").split("\n").length;
  if (line !== undefined && (line < 1 || line > lineCount)) {
    return fail(`${file}: no line ${line} (file has ${lineCount})`);
  }

  const entries = await loadEntries(ctx.root);
  const anchored = (name?: string) =>
    entries.flatMap((e) => {
      const anchor = e.anchors.find((a) => {
        const p = splitAnchor(a);
        return p.file === file && p.name === name;
      });
      return anchor ? [{ entry: e, anchor }] : [];
    });

  const shown = new Set<string>();
  const matches: { entry: Entry; anchor: string }[] = [];
  const take = (found: { entry: Entry; anchor: string }[]) => {
    for (const m of found) {
      if (shown.has(m.entry.id)) continue;
      shown.add(m.entry.id);
      matches.push(m);
    }
  };

  const symbols = await symbolsOf(path);
  if (line === undefined) {
    for (const e of entries) {
      const anchor = e.anchors.find((a) => splitAnchor(a).file === file);
      if (anchor) take([{ entry: e, anchor }]);
    }
  } else {
    const around = symbols
      .filter((s) => s.start <= line && line <= s.end)
      .sort((a, b) => a.end - a.start - (b.end - b.start));
    for (const s of around) take(anchored(s.name));
    take(anchored(undefined));
    if (matches.length === 0) {
      const what = around[0] ? `symbol ${around[0].name}` : "no enclosing symbol";
      return ok(`no entry for ${file}:${line} (${what}): nothing to explain`);
    }
  }
  if (matches.length === 0) return ok(`no entry anchored in ${file}`);

  const s = style(ctx.color);
  return ok(
    matches
      .map(({ entry, anchor }) =>
        [s.bold(entry.title), s.dim(`${entry.id}  ${entry.date}  anchor: ${anchor}`), entry.body]
          .filter(Boolean)
          .join("\n"),
      )
      .join("\n\n"),
  );
}

function locate(ctx: Context, given: string): string | undefined {
  for (const base of [ctx.cwd, ctx.root]) {
    const path = resolve(base, given);
    if (existsSync(path) && statSync(path).isFile() && !relative(ctx.root, path).startsWith("..")) return path;
  }
  return undefined;
}
