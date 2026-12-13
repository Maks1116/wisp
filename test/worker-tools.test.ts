import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { realRoot } from "../src/worker/paths.ts";
import { grep } from "../src/worker/search.ts";
import { runTool, shellFor } from "../src/worker/tools.ts";
import { tempDir } from "./support/harness.ts";

/** A root with a project in it, a secret beside it, and links that lead out. */
function project(dir: string) {
  const root = join(dir, "root");
  mkdirSync(join(root, "app", "src"), { recursive: true });
  writeFileSync(join(root, "app", "a.txt"), "one\ntwo\nthree\n");
  writeFileSync(join(root, "app", "src", "m.ts"), "export const x = 1;\n// TODO later\n");
  writeFileSync(join(dir, "secret.txt"), "the secret\n");
  symlinkSync(join(dir, "secret.txt"), join(root, "app", "out.txt"));
  symlinkSync(dir, join(root, "app", "up"));
  symlinkSync(join(dir, "missing.txt"), join(root, "app", "dangling.txt"));
  return { root: realRoot(root), cwd: join(realRoot(root), "app") };
}

test("read numbers lines from an offset, write makes folders, edit follows the built-in's rules", async () => {
  using dir = tempDir();
  const { root, cwd } = project(dir.path);
  expect(await runTool(root, cwd, "read", { file_path: "a.txt", offset: 2, limit: 1 })).toEqual({
    ok: true,
    text: "     2\ttwo",
  });
  expect((await runTool(root, cwd, "read", { file_path: join(cwd, "a.txt") })).text).toBe(
    "     1\tone\n     2\ttwo\n     3\tthree",
  );
  expect(await runTool(root, cwd, "read", { file_path: "src" })).toEqual({
    ok: false,
    text: "src is a folder: use glob to list it",
  });
  expect((await runTool(root, cwd, "write", { file_path: "new/deep/b.txt", content: "hi" })).ok).toBe(true);
  expect(readFileSync(join(cwd, "new/deep/b.txt"), "utf8")).toBe("hi");
  writeFileSync(join(cwd, "c.txt"), "x y x");
  expect((await runTool(root, cwd, "edit", { file_path: "c.txt", old_string: "x", new_string: "z" })).text).toContain(
    "occurs 2 times",
  );
  expect((await runTool(root, cwd, "edit", { file_path: "c.txt", old_string: "q", new_string: "z" })).text).toContain(
    "not found",
  );
  expect((await runTool(root, cwd, "edit", { file_path: "c.txt", old_string: "x", new_string: "x" })).ok).toBe(false);
  expect(await runTool(root, cwd, "edit", { file_path: "c.txt", old_string: "y", new_string: "$&$&" })).toMatchObject({
    ok: true,
    text: "Edited c.txt: one place.",
  });
  expect(readFileSync(join(cwd, "c.txt"), "utf8")).toBe("x $&$& x");
  expect(
    (await runTool(root, cwd, "edit", { file_path: "c.txt", old_string: "x", new_string: "w", replace_all: true }))
      .text,
  ).toBe("Edited c.txt: 2 places.");
  expect(readFileSync(join(cwd, "c.txt"), "utf8")).toBe("w $&$& w");
});

test("no path leads out of the root: .., absolute, a link to a file or folder outside, a dangling link", async () => {
  using dir = tempDir();
  const { root, cwd } = project(dir.path);
  const out = [
    { tool: "read", input: { file_path: "../../secret.txt" } },
    { tool: "read", input: { file_path: join(dir.path, "secret.txt") } },
    { tool: "read", input: { file_path: "/etc/hostname" } },
    { tool: "read", input: { file_path: "out.txt" } },
    { tool: "read", input: { file_path: "up/secret.txt" } },
    { tool: "write", input: { file_path: "up/planted.txt", content: "x" } },
    { tool: "write", input: { file_path: "../../planted.txt", content: "x" } },
    { tool: "edit", input: { file_path: "out.txt", old_string: "the", new_string: "a" } },
    { tool: "glob", input: { pattern: "*", path: "up" } },
    { tool: "grep", input: { pattern: "secret", path: ".." + "/.." } },
  ] as const;
  for (const { tool, input } of out) {
    const r = await runTool(root, cwd, tool, input);
    expect(r.ok).toBe(false);
    expect(r.text).toContain("outside the shared folder");
  }
  const dangling = await runTool(root, cwd, "write", { file_path: "dangling.txt", content: "x" });
  expect(dangling).toEqual({ ok: false, text: "dangling.txt cannot be resolved" });
  expect(readFileSync(join(dir.path, "secret.txt"), "utf8")).toBe("the secret\n");
  expect(() => readFileSync(join(dir.path, "planted.txt"))).toThrow();
  expect(() => readFileSync(join(dir.path, "missing.txt"))).toThrow();
  // A session folder outside the root is refused before any tool runs.
  expect((await runTool(root, dir.path, "read", { file_path: "secret.txt" })).text).toContain(
    "outside the shared folder",
  );
  // glob and grep list nothing reached through a link.
  expect((await runTool(root, cwd, "glob", { pattern: "**/*.txt" })).text).toBe("a.txt");
  expect((await runTool(root, cwd, "grep", { pattern: "secret" })).text).toBe("No matches.");
});

test("glob lists files by pattern, grep finds them by ripgrep or by a plain walk alike", async () => {
  using dir = tempDir();
  const { root, cwd } = project(dir.path);
  expect((await runTool(root, cwd, "glob", { pattern: "**/*.ts" })).text).toBe("src/m.ts");
  expect((await runTool(root, root, "glob", { pattern: "*.nothing" })).text).toBe("No files match.");
  const at = { root, cwd };
  for (const rg of [Bun.which("rg") ?? undefined, undefined]) {
    expect(await grep(at, { pattern: "todo", "-i": true }, rg)).toBe("src/m.ts");
    expect(await grep(at, { pattern: "TODO", output_mode: "content" }, rg)).toBe("src/m.ts:2:// TODO later");
    expect(await grep(at, { pattern: "o", output_mode: "count", glob: "*.txt" }, rg)).toBe("a.txt:2");
    expect(await grep(at, { pattern: "nowhere" }, rg)).toBe("No matches.");
  }
});

test("run uses the user's shell in the session's folder, reports failure, and is stopped at its timeout", async () => {
  using dir = tempDir();
  const { root, cwd } = project(dir.path);
  expect(await runTool(root, cwd, "run", { command: "pwd; echo oops >&2" })).toEqual({
    ok: true,
    text: `${cwd}\n[stderr]\noops`,
  });
  expect(await runTool(root, cwd, "run", { command: "exit 3" })).toEqual({ ok: false, text: "[exit code 3]" });
  const started = Date.now();
  const slow = await runTool(root, cwd, "run", { command: "sleep 5; echo never", timeout: 200 });
  expect(slow).toEqual({ ok: false, text: "[stopped after 200 ms]" });
  expect(Date.now() - started).toBeLessThan(3000);
  // Kept to size as it comes: 50 MB of output holds no more than the cap in memory.
  const flood = await runTool(root, cwd, "run", { command: "yes | head -c 50000000" });
  expect(flood.text).toContain("more bytes not kept");
  expect(flood.text.length).toBeLessThan(51_000);
  // A timeout ends what the command started, not only its shell.
  const before = Date.now();
  expect((await runTool(root, cwd, "run", { command: "sh -c 'sleep 30' & sleep 30", timeout: 200 })).text).toBe(
    "[stopped after 200 ms]",
  );
  expect(Date.now() - before).toBeLessThan(3000);
  expect(shellFor("ls", "linux", {})).toEqual(["/bin/sh", "-c", "ls"]);
});

test("a call that is not a tool, or has the wrong input, fails as text", async () => {
  using dir = tempDir();
  const { root, cwd } = project(dir.path);
  expect(await runTool(root, cwd, "delete" as never, {})).toEqual({
    ok: false,
    text: "this computer has no tool delete",
  });
  expect(await runTool(root, cwd, "read", {})).toEqual({ ok: false, text: "a path is needed" });
  expect(await runTool(root, cwd, "read", { file_path: "a.txt", offset: -1 })).toEqual({
    ok: false,
    text: "offset must be a whole number",
  });
  expect(await runTool(root, cwd, "grep", { pattern: "(" })).toMatchObject({ ok: false });
});
