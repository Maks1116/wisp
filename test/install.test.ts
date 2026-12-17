import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installTo, onPath } from "../src/install.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), "wisp-install-"));
  dirs.push(d);
  return d;
};

test("install copies the program as an executable wisp, creating the folder", () => {
  const from = join(temp(), "built");
  writeFileSync(from, "one");
  const dir = join(temp(), "a", "bin");
  const to = installTo(from, dir);
  expect(to).toBe(join(dir, "wisp"));
  expect(readFileSync(to, "utf8")).toBe("one");
  expect(statSync(to).mode & 0o777).toBe(0o755);
});

test("install replaces an older wisp by a new file, so a running one keeps its own", () => {
  const from = join(temp(), "built");
  const dir = temp();
  writeFileSync(from, "one");
  const to = installTo(from, dir);
  const before = statSync(to).ino;
  writeFileSync(from, "two");
  installTo(from, dir);
  expect(readFileSync(to, "utf8")).toBe("two");
  expect(statSync(to).ino).not.toBe(before);
});

test("onPath matches a folder in PATH however it is written", () => {
  expect(onPath("/home/v/.local/bin", "/usr/bin:/home/v/.local/bin/")).toBe(true);
  expect(onPath("/home/v/.local/bin", "/usr/bin")).toBe(false);
  expect(onPath("/home/v/.local/bin", undefined)).toBe(false);
});
