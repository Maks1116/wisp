// `bun tools/release.ts [--dry-run]`: names the next release, moves the changelog's Unreleased lines
// under it and sets package.json, then prints what a person runs to publish it (kb/versions.md).
// It commits, tags, pushes and publishes nothing itself.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { VERSION_FORM } from "../src/build.ts";

/** `2026.12.N`: N after the month's highest tag, else 0. */
export function nextVersion(today: Date, tags: string[]): string {
  const year = today.getFullYear();
  const month = today.getMonth() + 1;
  let next = 0;
  for (const tag of tags) {
    const m = VERSION_FORM.exec(tag.replace(/^v/, ""));
    if (m && Number(m[1]) === year && Number(m[2]) === month) next = Math.max(next, Number(m[3]) + 1);
  }
  return `${year}.${month}.${next}`;
}

/** `2026-12-17` in local time, as the person releasing reads the calendar. */
export function dayOf(d: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/**
 * The changelog with Unreleased's lines under `## <version> (<day>)` and Unreleased left empty above
 * it. An undated heading of that version already there takes them. `notes` is the new section's lines.
 */
export function cutChangelog(
  markdown: string,
  version: string,
  day: string,
): { text: string; notes: string } | { error: string } {
  const lines = markdown.split("\n");
  const start = lines.findIndex((l) => /^##\s+Unreleased\s*$/.test(l));
  if (start < 0) return { error: "CHANGELOG.md has no ## Unreleased heading" };
  let end = lines.findIndex((l, i) => i > start && l.startsWith("## "));
  if (end < 0) end = lines.length;
  const moved = lines.slice(start + 1, end).filter((l) => l.startsWith("- "));
  const rest = lines.slice(end);
  const own = rest[0] !== undefined && new RegExp(`^##\\s+${version.replaceAll(".", "\\.")}\\s*$`).test(rest[0]);
  let body: string[];
  if (own) {
    const next = rest.findIndex((l, i) => i > 0 && l.startsWith("## "));
    const stop = next < 0 ? rest.length : next;
    const had = rest.slice(1, stop).filter((l) => l.startsWith("- "));
    body = [...moved, ...had];
    rest.splice(0, stop);
  } else {
    body = moved;
  }
  if (!body.length) return { error: "nothing under ## Unreleased to release" };
  const section = [`## ${version} (${day})`, "", ...body, ""];
  const text = [...lines.slice(0, start + 1), "", ...section, ...rest].join("\n").replace(/\n{3,}/g, "\n\n");
  return { text, notes: `${body.join("\n")}\n` };
}

/** package.json with `version` set, kept right after `name`. */
export function withVersion(json: string, version: string): string {
  const pkg = JSON.parse(json) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(pkg)) {
    if (k === "version") continue;
    out[k] = v;
    if (k === "name") out.version = version;
  }
  if (!("version" in out)) out.version = version;
  return `${JSON.stringify(out, null, 2)}\n`;
}

export type Git = (args: string[]) => { code: number; out: string };

const gitIn =
  (root: string): Git =>
  (args) => {
    const got = Bun.spawnSync(["git", ...args], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    return { code: got.exitCode ?? 1, out: `${got.stdout}${got.stderr}`.trim() };
  };

/** What the release does, or why it will not. A dry run writes nothing and goes on past a refusal. */
export function release(o: { root: string; today: Date; dryRun: boolean; git?: Git }): {
  ok: boolean;
  lines: string[];
} {
  const git = o.git ?? gitIn(o.root);
  const lines: string[] = [];
  const refusals: string[] = [];
  const branch = git(["rev-parse", "--abbrev-ref", "HEAD"]);
  if (branch.code !== 0) return { ok: false, lines: ["not released: this folder is no git checkout"] };
  if (branch.out !== "main") refusals.push(`on branch ${branch.out}, not main`);
  if (git(["status", "--porcelain"]).out) refusals.push("this folder has local changes");
  for (const why of refusals) lines.push(`${o.dryRun ? "would refuse" : "not released"}: ${why}`);
  if (refusals.length && !o.dryRun) return { ok: false, lines };

  const tags = git(["tag", "--list", "v*"]).out.split("\n").filter(Boolean);
  const version = nextVersion(o.today, tags);
  const tag = `v${version}`;
  const day = dayOf(o.today);
  const changelog = join(o.root, "CHANGELOG.md");
  const pkgPath = join(o.root, "package.json");
  if (!existsSync(changelog) || !existsSync(pkgPath))
    return { ok: false, lines: [...lines, "not released: CHANGELOG.md or package.json is missing"] };
  const cut = cutChangelog(readFileSync(changelog, "utf8"), version, day);
  if ("error" in cut) return { ok: false, lines: [...lines, `not released: ${cut.error}`] };
  const notes = join("dist", `notes-${tag}.md`);

  if (o.dryRun) {
    lines.push(`would release ${version} (${day})`);
  } else {
    writeFileSync(changelog, cut.text);
    writeFileSync(pkgPath, withVersion(readFileSync(pkgPath, "utf8"), version));
    lines.push(`${version} (${day}): CHANGELOG.md and package.json are set`);
  }
  lines.push(
    "",
    `notes: the ${cut.notes.trimEnd().split("\n").length} lines under ## ${version}`,
    "",
    "left for you:",
    `git commit -am "Release ${version}"`,
    `git tag -a ${tag} -m ${version}`,
    "bun run build:linux && bun run build:windows",
    `mkdir -p dist && bun tools/release.ts --notes ${version} > ${notes}`,
    `git push origin main ${tag}`,
    `gh release create ${tag} --title ${version} --notes-file ${notes} dist/wisp dist/wisp.exe`,
  );
  return { ok: true, lines };
}

/** A released section's lines, for `--notes VERSION`. */
export function notesOf(markdown: string, version: string): string | undefined {
  const lines = markdown.split("\n");
  const start = lines.findIndex((l) => new RegExp(`^##\\s+${version.replaceAll(".", "\\.")}(\\s|$)`).test(l));
  if (start < 0) return undefined;
  const end = lines.findIndex((l, i) => i > start && l.startsWith("## "));
  return `${lines
    .slice(start + 1, end < 0 ? lines.length : end)
    .filter((l) => l.startsWith("- "))
    .join("\n")}\n`;
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  if (argv[0] === "--notes" && argv[1]) {
    const notes = notesOf(readFileSync("CHANGELOG.md", "utf8"), argv[1]);
    if (!notes) {
      console.error(`no ## ${argv[1]} in CHANGELOG.md`);
      process.exit(1);
    }
    process.stdout.write(notes);
    process.exit(0);
  }
  if (argv.some((a) => a !== "--dry-run")) {
    console.error("usage: bun tools/release.ts [--dry-run] | --notes VERSION");
    process.exit(2);
  }
  const done = release({ root: process.cwd(), today: new Date(), dryRun: argv.includes("--dry-run") });
  for (const line of done.lines) (done.ok ? console.log : console.error)(line);
  process.exit(done.ok ? 0 : 1);
}
