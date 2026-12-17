import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compareVersions, packageVersionOf } from "../src/build.ts";
import { commitOf, launchLine, releaseOf, versionLine } from "../src/update/commit.ts";
import { cutChangelog, nextVersion, notesOf, release, withVersion } from "../tools/release.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const git = (cwd: string, ...args: string[]) => {
  const got = Bun.spawnSync(["git", ...args], {
    cwd,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "t",
      GIT_AUTHOR_EMAIL: "t@example.invalid",
      GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@example.invalid",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
    },
  });
  if (got.exitCode !== 0) throw new Error(got.stderr.toString());
  return got.stdout.toString().trim();
};

const CHANGELOG = "# Changelog\n\n## Unreleased\n\n- New one\n\n## 2026.12.0\n\n- First\n";

/** A checkout of wisp on main with a changelog and package.json, committed. */
function checkout(changelog = CHANGELOG) {
  const root = mkdtempSync(join(tmpdir(), "wisp-release-"));
  dirs.push(root);
  git(root, "init", "-q", "-b", "main");
  writeFileSync(join(root, "CHANGELOG.md"), changelog);
  writeFileSync(join(root, "package.json"), '{\n  "name": "wisp",\n  "private": true\n}\n');
  git(root, "add", ".");
  git(root, "commit", "-qm", "First");
  return root;
}

const DEC = new Date(2026, 11, 17, 12);

test("the next version counts this month's releases from 0", () => {
  expect(nextVersion(DEC, [])).toBe("2026.12.0");
  expect(nextVersion(DEC, ["v2026.12.0", "v2026.12.1", "v2026.11.4", "vbad"])).toBe("2026.12.2");
  expect(nextVersion(new Date(2027, 0, 2), ["v2026.12.9"])).toBe("2027.1.0");
  expect(nextVersion(DEC, ["v2026.12.9"])).toBe("2026.12.10");
  expect(compareVersions("2026.12.10", "2026.12.9")).toBeGreaterThan(0);
  expect(compareVersions("2026.12.0", "2027.1.0")).toBeLessThan(0);
  expect(compareVersions("2026.12.0", "2026.12.0")).toBe(0);
});

test("the changelog's Unreleased lines move under the dated version, and an undated heading of it takes them", () => {
  const first = cutChangelog(CHANGELOG, "2026.12.0", "2026-12-17");
  expect(first).toEqual({
    text: "# Changelog\n\n## Unreleased\n\n## 2026.12.0 (2026-12-17)\n\n- New one\n- First\n",
    notes: "- New one\n- First\n",
  });
  const text = (first as { text: string }).text.replace("## Unreleased\n", "## Unreleased\n\n- Later\n");
  const second = cutChangelog(text, "2026.12.1", "2026-12-20") as { text: string };
  expect(second.text).toBe(
    "# Changelog\n\n## Unreleased\n\n## 2026.12.1 (2026-12-20)\n\n- Later\n\n## 2026.12.0 (2026-12-17)\n\n- New one\n- First\n",
  );
  expect(notesOf(second.text, "2026.12.0")).toBe("- New one\n- First\n");
  expect(notesOf(second.text, "2026.12.5")).toBeUndefined();
  expect(cutChangelog(second.text, "2026.12.2", "2026-12-21")).toEqual({
    error: "nothing under ## Unreleased to release",
  });
  expect(cutChangelog("# Changelog\n", "2026.12.0", "2026-12-17")).toEqual({
    error: "CHANGELOG.md has no ## Unreleased heading",
  });
  expect(withVersion('{\n  "name": "wisp",\n  "version": "2026.11.0",\n  "private": true\n}\n', "2026.12.0")).toBe(
    '{\n  "name": "wisp",\n  "version": "2026.12.0",\n  "private": true\n}\n',
  );
});

test("the release script refuses a dirty tree or another branch, and only prints what a person runs", () => {
  const root = checkout();
  writeFileSync(join(root, "stray.txt"), "x");
  expect(release({ root, today: DEC, dryRun: false })).toEqual({
    ok: false,
    lines: ["not released: this folder has local changes"],
  });
  // A dry run says it would refuse, goes on, and writes nothing.
  const dry = release({ root, today: DEC, dryRun: true });
  expect(dry.ok).toBe(true);
  expect(dry.lines.slice(0, 2)).toEqual([
    "would refuse: this folder has local changes",
    "would release 2026.12.0 (2026-12-17)",
  ]);
  expect(readFileSync(join(root, "CHANGELOG.md"), "utf8")).toBe(CHANGELOG);
  rmSync(join(root, "stray.txt"));
  git(root, "checkout", "-qb", "work");
  expect(release({ root, today: DEC, dryRun: false }).lines).toEqual(["not released: on branch work, not main"]);
  git(root, "checkout", "-q", "main");

  const done = release({ root, today: DEC, dryRun: false });
  expect(done.ok).toBe(true);
  expect(done.lines).toContain("git tag -a v2026.12.0 -m 2026.12.0");
  expect(done.lines).toContain(
    "gh release create v2026.12.0 --title 2026.12.0 --notes-file dist/notes-v2026.12.0.md dist/wisp dist/wisp.exe",
  );
  expect(readFileSync(join(root, "CHANGELOG.md"), "utf8")).toContain("## 2026.12.0 (2026-12-17)");
  expect(packageVersionOf(root)).toBe("2026.12.0");
  // Nothing committed, tagged or pushed.
  expect(git(root, "tag", "--list")).toBe("");
  expect(git(root, "rev-list", "--count", "HEAD")).toBe("1");

  // Once tagged, the next release this month is .1, and the commit at the tag is that release.
  git(root, "commit", "-qam", "Release 2026.12.0");
  git(root, "tag", "-a", "v2026.12.0", "-m", "2026.12.0");
  const commit = commitOf(root)!;
  expect(releaseOf(commit, "2026.12.0")).toBe("2026.12.0");
  writeFileSync(
    join(root, "CHANGELOG.md"),
    readFileSync(join(root, "CHANGELOG.md"), "utf8").replace("## Unreleased\n", "## Unreleased\n\n- More\n"),
  );
  git(root, "commit", "-qam", "More");
  expect(release({ root, today: DEC, dryRun: true }).lines[0]).toBe("would release 2026.12.1 (2026-12-17)");
  // A checkout ahead of its tag is no release, and says its commit.
  const ahead = commitOf(root)!;
  expect(releaseOf(ahead, "2026.12.0")).toBeUndefined();
  expect(versionLine(undefined, ahead)).toBe(`wisp ${ahead.sha.slice(0, 7)} (${ahead.date.slice(0, 10)})`);
});

test("the version line and the launch line", () => {
  const commit = { sha: "2cfd5ca".padEnd(40, "0"), date: "2026-12-17T10:00:00+01:00" };
  expect(versionLine("2026.12.0", commit)).toBe("wisp 2026.12.0 (2cfd5ca, 2026-12-17)");
  expect(versionLine(undefined, commit)).toBe("wisp 2cfd5ca (2026-12-17)");
  expect(launchLine("2026.12.0", commit, 80)).toBe("2026.12.0  2026-12-17  2cfd5ca");
  expect(launchLine("2026.12.0", commit, 22)).toBe("2026.12.0  2026-12-17");
  expect(launchLine("2026.12.0", commit, 5)).toBe("2026.12.0");
  expect(launchLine(undefined, commit, 80)).toBe("2026-12-17  2cfd5ca");
});
