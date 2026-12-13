import { afterEach, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { forgetFiles, listFiles } from "../src/core/files.ts";
import { type FakeCore, startFake, tempDir } from "./support/harness.ts";

let dir: ReturnType<typeof tempDir>;
let fake: FakeCore | undefined;

afterEach(async () => {
  await fake?.core.stop();
  fake = undefined;
  forgetFiles();
  dir[Symbol.dispose]();
});

function tree(root: string, files: string[]) {
  for (const file of files) {
    mkdirSync(join(root, file, ".."), { recursive: true });
    writeFileSync(join(root, file), "x");
  }
}

const git = (cwd: string, ...args: string[]) =>
  Bun.spawnSync(["git", ...args], { cwd, stdout: "ignore", stderr: "ignore" });

test("in a git work tree: tracked and untracked files, not ignored ones, with their folders", async () => {
  dir = tempDir();
  const root = join(dir.path, "repo");
  tree(root, ["src/main.ts", "src/core/session.ts", "README.md", ".gitignore", "build/out.js", "notes.txt"]);
  writeFileSync(join(root, ".gitignore"), "build/\n");
  git(root, "init", "-q");
  git(root, "add", "src", "README.md", ".gitignore");
  const all = await listFiles(root, "", 100);
  expect(all.map((f) => (f.dir ? `${f.path}/` : f.path)).sort()).toEqual([
    ".gitignore",
    "README.md",
    "notes.txt",
    "src/",
    "src/core/",
    "src/core/session.ts",
    "src/main.ts",
  ]);
});

test("outside git: a walk that skips dot folders and node_modules", async () => {
  dir = tempDir();
  tree(dir.path, ["a/b.ts", ".hidden/c.ts", "node_modules/x/index.js", ".env", "top.md"]);
  const all = await listFiles(dir.path, "", 100);
  expect(all.map((f) => (f.dir ? `${f.path}/` : f.path)).sort()).toEqual([".env", "a/", "a/b.ts", "top.md"]);
});

test("ranking: a name that starts with the query, then a name that contains it, then the path. Capped", async () => {
  dir = tempDir();
  tree(dir.path, [
    "docs/session-notes.md",
    "src/session.ts",
    "src/core/old-session.ts",
    "sessions/x.txt",
    "src/main.ts",
  ]);
  const found = await listFiles(dir.path, "sess", 100);
  expect(found.map((f) => f.path)).toEqual([
    "sessions",
    "src/session.ts",
    "docs/session-notes.md",
    "src/core/old-session.ts",
    "sessions/x.txt",
  ]);
  expect(await listFiles(dir.path, "SRC/MA", 100)).toEqual([{ path: "src/main.ts", dir: false }]);
  expect(await listFiles(dir.path, "s", 2)).toHaveLength(2);
});

test("a query never reaches outside the folder", async () => {
  dir = tempDir();
  tree(dir.path, ["inner/a.txt", "outer.txt"]);
  const inner = join(dir.path, "inner");
  expect(await listFiles(inner, "../outer", 50)).toEqual([]);
  expect(await listFiles(inner, "/etc/passwd", 50)).toEqual([]);
});

test("the list is kept for a few seconds per folder, and list_files serves it over the socket", async () => {
  dir = tempDir();
  tree(dir.path, ["one.txt"]);
  expect((await listFiles(dir.path, "", 50)).map((f) => f.path)).toEqual(["one.txt"]);
  tree(dir.path, ["two.txt"]);
  expect((await listFiles(dir.path, "", 50)).map((f) => f.path)).toEqual(["one.txt"]);
  forgetFiles();
  fake = await startFake(join(dir.path, ".wisp"));
  const c = await fake.client();
  const { session } = await c.request({ type: "create_session", cwd: dir.path });
  const { files } = await c.request({ type: "list_files", session: session.id, query: "t" });
  expect(files.map((f) => f.path).sort()).toEqual(["one.txt", "two.txt"]);
});
