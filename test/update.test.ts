import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installTo } from "../src/install.ts";
import { compiledWords, type Run, updateSource } from "../src/update/apply.ts";
import { markSeen, sections, seenSection, unseen } from "../src/update/changelog.ts";
import { checkUpdate, EVERY_MS, REPO, updateSettings, updateWords } from "../src/update/check.ts";
import { afterUpdate, changelogCommand, HOW_WORDS, howToUpdate, updateCommand } from "../src/update/cli.ts";
import { commitLine, commitOf } from "../src/update/commit.ts";
import { installRecord, recordInstall, updateInstalled } from "../src/update/installed.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), "wisp-update-"));
  dirs.push(d);
  return d;
};

const SHA = "a".repeat(40);

/** A fetch that answers from `routes` by path and records every request. */
function fakeFetch(routes: Record<string, { status: number; body?: unknown }>) {
  const seen: { url: string; headers: Record<string, string> }[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    seen.push({ url, headers: { ...(init?.headers as Record<string, string>) } });
    const path = url.replace("https://api.github.com/repos/", "");
    const hit = routes[path];
    if (!hit) throw new Error("offline");
    return new Response(JSON.stringify(hit.body ?? {}), { status: hit.status });
  }) as unknown as typeof fetch;
  return { f, seen };
}

test("the check asks GitHub's compare once, with only a User-Agent, and keeps the answer 6 hours", async () => {
  const cache = join(temp(), "update.json");
  const { f, seen } = fakeFetch({
    [`${REPO}/compare/${SHA}...main`]: {
      status: 200,
      body: { ahead_by: 2, commits: [{ commit: { message: "Older\n\nbody" } }, { commit: { message: "Newer" } }] },
    },
  });
  const o = { sha: SHA, repo: REPO, cache, fetch: f, now: 1000 };
  expect(await checkUpdate(o)).toEqual({ behind: 2, subjects: ["Newer", "Older"] });
  expect(seen).toEqual([
    { url: `https://api.github.com/repos/${REPO}/compare/${SHA}...main`, headers: { "User-Agent": "wisp" } },
  ]);
  expect(await checkUpdate({ ...o, now: 1000 + EVERY_MS - 1 })).toEqual({ behind: 2, subjects: ["Newer", "Older"] });
  expect(seen.length).toBe(1);
  await checkUpdate({ ...o, now: 1000 + EVERY_MS });
  expect(seen.length).toBe(2);
  // Another commit is another question.
  await checkUpdate({ ...o, sha: "b".repeat(40), now: 1000 + EVERY_MS });
  expect(seen.length).toBe(3);
  expect(updateWords({ behind: 2, subjects: [] })).toBe("2 new");
  expect(updateWords({ behind: 0, subjects: [] })).toBeUndefined();
});

test("a commit GitHub lacks falls back to main's head and reads as differs, and any failure says nothing", async () => {
  const cache = join(temp(), "update.json");
  const { f } = fakeFetch({
    [`${REPO}/compare/${SHA}...main`]: { status: 404 },
    [`${REPO}/commits/main`]: { status: 200, body: { sha: "c".repeat(40), commit: { message: "Head" } } },
  });
  const differs = await checkUpdate({ sha: SHA, repo: REPO, cache, fetch: f });
  expect(differs).toEqual({ behind: 0, subjects: ["Head"], differs: true });
  expect(updateWords(differs)).toBe("main differs");
  const down = fakeFetch({ [`${REPO}/compare/${SHA}...main`]: { status: 500 } });
  expect(await checkUpdate({ sha: SHA, repo: REPO, cache: join(temp(), "u.json"), fetch: down.f })).toBeUndefined();
  const offline = fakeFetch({});
  const lost = join(temp(), "u.json");
  expect(await checkUpdate({ sha: SHA, repo: REPO, cache: lost, fetch: offline.f })).toBeUndefined();
  expect(existsSync(lost)).toBe(false);
});

test("[update] turns the check off or names another repository, and the tests' variable turns it off", () => {
  const dir = temp();
  const file = join(dir, "config.toml");
  expect(updateSettings(file, {})).toEqual({ check: true, repo: REPO });
  writeFileSync(file, '[update]\ncheck = false\nrepo = "someone/fork"\n');
  expect(updateSettings(file, {})).toEqual({ check: false, repo: "someone/fork" });
  writeFileSync(file, '[update]\nrepo = "../../evil"\n');
  expect(updateSettings(file, {})).toEqual({ check: true, repo: REPO });
  expect(updateSettings(file, { WISP_UPDATE_CHECK: "off" }).check).toBe(false);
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

/** An upstream repository and a clone of it on main, both in temp folders. */
function repos() {
  const up = temp();
  git(up, "init", "-q", "-b", "main");
  writeFileSync(join(up, "bun.lock"), "one");
  writeFileSync(join(up, "a.txt"), "1");
  git(up, "add", ".");
  git(up, "commit", "-qm", "First");
  const clone = join(temp(), "clone");
  git(tmpdir(), "clone", "-q", up, clone);
  return { up, clone };
}

/** Real git, and bun install only recorded. */
function recorded() {
  const calls: string[][] = [];
  const exec: Run = async (cmd, cwd) => {
    calls.push(cmd);
    if (cmd[0] === "bun") return { code: 0, out: "" };
    const got = Bun.spawnSync(cmd, { cwd, env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" } });
    return { code: got.exitCode ?? 1, out: `${got.stdout}${got.stderr}`.trim() };
  };
  return { calls, exec };
}

test("a clean checkout on main pulls, installs only when the lockfile changed, and never restarts", async () => {
  const { up, clone } = repos();
  const first = recorded();
  expect(await updateSource(clone, first.exec)).toEqual({ ok: true, lines: ["already up to date"] });
  writeFileSync(join(up, "a.txt"), "2");
  git(up, "commit", "-qam", "Second");
  const second = recorded();
  expect(await updateSource(clone, second.exec)).toEqual({ ok: true, lines: ["updated: reopen wisp to use it"] });
  expect(readFileSync(join(clone, "a.txt"), "utf8")).toBe("2");
  expect(second.calls.some((c) => c[0] === "bun")).toBe(false);
  writeFileSync(join(up, "bun.lock"), "two");
  git(up, "commit", "-qam", "Third");
  const third = recorded();
  await updateSource(clone, third.exec);
  expect(third.calls).toContainEqual(["bun", "install", "--frozen-lockfile"]);
  expect(third.calls.every((c) => c[0] === "git" || c[0] === "bun")).toBe(true);
  expect(third.calls.some((c) => c.includes("restart"))).toBe(false);
  const socket = join(temp(), "core.sock");
  writeFileSync(socket, "");
  expect(afterUpdate(["updated: reopen wisp to use it"], true, socket)).toEqual([
    "updated: reopen wisp to use it",
    "wisp restart - restart the core on this computer",
  ]);
  expect(afterUpdate(["already up to date"], true, socket)).toEqual(["already up to date"]);
});

test("local changes or another branch are refused in a few words", async () => {
  const { clone } = repos();
  writeFileSync(join(clone, "a.txt"), "mine");
  expect(await updateSource(clone, recorded().exec)).toEqual({
    ok: false,
    lines: ["not updated: this folder has local changes"],
  });
  git(clone, "checkout", "-q", "a.txt");
  git(clone, "checkout", "-qb", "work");
  expect(await updateSource(clone, recorded().exec)).toEqual({
    ok: false,
    lines: ["not updated: on branch work, not main"],
  });
});

test("wisp update in a checkout pulls it, and a built wisp only says how far behind it is", async () => {
  const { up, clone } = repos();
  writeFileSync(join(up, "a.txt"), "2");
  git(up, "commit", "-qam", "Second");
  const out: string[] = [];
  const io = { out: (l: string) => out.push(l), err: (l: string) => out.push(`! ${l}`) };
  const commit = commitOf(clone)!;
  expect(commit.source).toBe(clone);
  expect(commitLine({ sha: SHA, date: "2026-12-14T10:00:00+01:00" })).toBe("2026-12-14  aaaaaaa");
  expect(await updateCommand({ commit, folder: temp(), io, exec: recorded().exec })).toBe(0);
  expect(out).toEqual(["updated: reopen wisp to use it"]);
  out.length = 0;
  const { f } = fakeFetch({ [`${REPO}/compare/${SHA}...main`]: { status: 200, body: { ahead_by: 3, commits: [] } } });
  expect(await updateCommand({ commit: { sha: SHA, date: "" }, folder: temp(), io, fetch: f })).toBe(0);
  expect(out).toEqual(compiledWords(REPO, "3 new"));
  expect(out[0]).toBe("3 new on main");
  expect(out[1]).toBe(`source: https://github.com/${REPO}`);
});

test("the changelog: dated sections newest first, none shown before the first launch, then only newer ones", () => {
  const all = sections("# Changelog\n\n## 2026-12-17\n\n- B\n- C\n\n## 2026-12-14\n\n- A\n");
  expect(all).toEqual([
    { date: "2026-12-17", lines: ["B", "C"] },
    { date: "2026-12-14", lines: ["A"] },
  ]);
  expect(unseen(all, undefined)).toEqual([]);
  expect(unseen(all, "2026-12-14")).toEqual([all[0]!]);
  const folder = join(temp(), "wisp");
  expect(seenSection(folder)).toBeUndefined();
  markSeen(folder, "2026-12-17");
  expect(seenSection(folder)).toBe("2026-12-17");
  const real = sections();
  expect(real.length).toBeGreaterThan(3);
  expect(real.every((s) => /^\d{4}-\d{2}-\d{2}$/.test(s.date) && s.lines.length)).toBe(true);
  expect([...real.map((s) => s.date)].sort().reverse()).toEqual(real.map((s) => s.date));
  const printed: string[] = [];
  changelogCommand({ out: (l) => printed.push(l), err: () => {} });
  expect(printed[0]).toStartWith("# Changelog");
});

/** A clone that is a checkout of wisp, as `wisp install` finds one: package.json named wisp, and .git. */
function wispRepos() {
  const { up, clone } = repos();
  writeFileSync(join(up, "package.json"), '{"name":"wisp"}');
  writeFileSync(join(up, ".gitignore"), "dist/\n");
  git(up, "add", ".");
  git(up, "commit", "-qm", "Package");
  git(clone, "pull", "-q", "--ff-only");
  return { up, clone };
}

/** Real git, and a build that writes `dist/wisp` with `text`, or fails. */
function building(text: string, fails = false) {
  const calls: string[][] = [];
  const exec: Run = async (cmd, cwd) => {
    calls.push(cmd);
    if (cmd.join(" ") === "bun run build:linux") {
      if (fails) return { code: 1, out: "error: it broke" };
      Bun.spawnSync(["mkdir", "-p", join(cwd, "dist")]);
      writeFileSync(join(cwd, "dist", "wisp"), text);
      return { code: 0, out: "" };
    }
    if (cmd[0] === "bun") return { code: 0, out: "" };
    const got = Bun.spawnSync(cmd, { cwd, env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" } });
    return { code: got.exitCode ?? 1, out: `${got.stdout}${got.stderr}`.trim() };
  };
  return { calls, exec };
}

test("install records the checkout that built the program, and a program from no checkout records nothing", () => {
  const { clone } = wispRepos();
  const folder = temp();
  const bin = temp();
  recordInstall(folder, join(clone, "dist", "wisp"), join(bin, "wisp"));
  expect(installRecord(folder)).toEqual({ source: clone, path: join(bin, "wisp") });
  expect(howToUpdate({ sha: SHA, date: "" }, folder, "linux")).toEqual({
    kind: "installed",
    record: { source: clone, path: join(bin, "wisp") },
  });
  expect(howToUpdate({ sha: SHA, date: "" }, folder, "win32")).toEqual({ kind: "told" });
  expect(HOW_WORDS.installed).toBe("enter - pull, build and install");
  recordInstall(folder, join(temp(), "dist", "wisp"), join(bin, "wisp"));
  expect(installRecord(folder)).toBeUndefined();
  // A checkout that is gone is no record.
  const gone = wispRepos().clone;
  recordInstall(folder, join(gone, "dist", "wisp"), join(bin, "wisp"));
  rmSync(gone, { recursive: true, force: true });
  expect(installRecord(folder)).toBeUndefined();
  expect(howToUpdate({ sha: SHA, date: "" }, folder, "linux")).toEqual({ kind: "told" });
});

test("an installed wisp pulls its checkout, builds, and installs over its path, step by step", async () => {
  const { up, clone } = wispRepos();
  const bin = temp();
  const path = join(bin, "wisp");
  writeFileSync(path, "old");
  const record = { source: clone, path };
  const which = () => "/usr/bin/bun";
  writeFileSync(join(up, "a.txt"), "2");
  git(up, "commit", "-qam", "Second");
  const done = await updateInstalled(record, SHA, { exec: building("new").exec, put: installTo, which });
  expect(done).toEqual({ ok: true, lines: ["pulled", "built", `installed ${path}`, "updated: reopen wisp to use it"] });
  expect(readFileSync(path, "utf8")).toBe("new");
  expect(afterUpdate(done.lines, done.ok, undefined)).toEqual(done.lines);
  // The program is the checkout's commit already: nothing is built.
  const head = git(clone, "rev-parse", "HEAD");
  const same = building("again");
  expect(await updateInstalled(record, head, { exec: same.exec, put: installTo, which })).toEqual({
    ok: true,
    lines: ["already up to date"],
  });
  expect(same.calls.some((c) => c.includes("build:linux"))).toBe(false);
});

test("a failed build leaves the installed program alone, and missing bun or local changes are refused", async () => {
  const { up, clone } = wispRepos();
  const path = join(temp(), "wisp");
  writeFileSync(path, "old");
  const record = { source: clone, path };
  const which = () => "/usr/bin/bun";
  writeFileSync(join(up, "a.txt"), "2");
  git(up, "commit", "-qam", "Second");
  const put = (from: string, dir: string) => installTo(from, dir);
  expect(await updateInstalled(record, SHA, { exec: building("x", true).exec, put, which })).toEqual({
    ok: false,
    lines: ["pulled", "the build failed", "error: it broke"],
  });
  expect(readFileSync(path, "utf8")).toBe("old");
  expect(await updateInstalled(record, SHA, { exec: building("x").exec, put, which: () => null })).toEqual({
    ok: false,
    lines: ["not updated: bun is not on PATH"],
  });
  writeFileSync(join(clone, "a.txt"), "mine");
  expect(await updateInstalled(record, SHA, { exec: building("x").exec, put, which })).toEqual({
    ok: false,
    lines: ["not updated: this folder has local changes"],
  });
  expect(readFileSync(path, "utf8")).toBe("old");
});

test("the install record is written when the config folder does not exist yet", async () => {
  const { mkdtempSync, mkdirSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { installRecord, recordInstall } = await import("../src/update/installed.ts");
  const root = mkdtempSync(join(tmpdir(), "wisp-record-"));
  mkdirSync(join(root, "src/.git"), { recursive: true });
  mkdirSync(join(root, "src/dist"));
  writeFileSync(join(root, "src/package.json"), JSON.stringify({ name: "wisp" }));
  const folder = join(root, "config/wisp");
  recordInstall(folder, join(root, "src/dist/wisp"), join(root, "bin/wisp"));
  expect(installRecord(folder)).toEqual({ source: join(root, "src"), path: join(root, "bin/wisp") });
});
