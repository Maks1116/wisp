import { expect, test } from "bun:test";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { clientFolder, deviceKey } from "../src/client/identity.ts";
import { hunksOf } from "../src/worker/diff.ts";
import { inside, realRoot } from "../src/worker/paths.ts";
import { killTree, runTool, shellFor, shellName } from "../src/worker/tools.ts";
import { tempDir } from "./support/harness.ts";

const none = () => null;
const has = (cmd: string) => (cmd === "pwsh" ? "C:\\Program Files\\PowerShell\\7\\pwsh.exe" : null);

test("on Windows a command goes to PowerShell without profile or prompts, pwsh when installed", () => {
  const ps = [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; dir",
  ];
  expect(shellFor("dir", "win32", {}, has)).toEqual(["pwsh", ...ps]);
  expect(shellFor("dir", "win32", { SHELL: "/bin/bash" }, none)).toEqual(["powershell.exe", ...ps]);
  expect(shellName("win32", has)).toBe("PowerShell 7 (pwsh)");
  expect(shellName("win32", none)).toBe("Windows PowerShell");
  expect(shellFor("ls", "linux", { SHELL: "/bin/zsh" }, none)).toEqual(["/bin/zsh", "-c", "ls"]);
});

test("a timeout on Windows ends the whole tree with taskkill", () => {
  const spawned: string[][] = [];
  killTree(4242, "win32", (cmd) => spawned.push(cmd));
  expect(spawned).toEqual([["taskkill", "/T", "/F", "/PID", "4242"]]);
});

test("on Windows a path is inside the root without regard to case or slashes, and never on another drive", () => {
  const root = "C:\\Users\\Ann\\Project";
  expect(inside(root, "C:\\Users\\Ann\\Project", "win32")).toBe(true);
  expect(inside(root, "c:\\users\\ann\\project\\src\\a.ts", "win32")).toBe(true);
  expect(inside(root, "C:/Users/Ann/Project/src", "win32")).toBe(true);
  expect(inside(root, "C:\\Users\\Ann\\Project2\\a.ts", "win32")).toBe(false);
  expect(inside(root, "C:\\Users\\Ann\\secret.txt", "win32")).toBe(false);
  expect(inside(root, "D:\\Users\\Ann\\Project\\a.ts", "win32")).toBe(false);
  expect(inside(root, "\\\\server\\share\\Project", "win32")).toBe(false);
  expect(inside(root, "C:\\Users\\Ann\\Project\\..foo\\a", "win32")).toBe(true);
  // Elsewhere case counts.
  expect(inside("/home/ann/project", "/home/ann/Project/a", "linux")).toBe(false);
  expect(inside("/home/ann/project", "/home/ann/project/a", "linux")).toBe(true);
});

test("on Windows the pairing and key live in %APPDATA%\\wisp, and the key file's mode is not held against it", () => {
  expect(clientFolder({ APPDATA: "C:\\Users\\Ann\\AppData\\Roaming" }, "win32")).toBe(
    "C:\\Users\\Ann\\AppData\\Roaming\\wisp",
  );
  expect(clientFolder({ USERPROFILE: "C:\\Users\\Ann" }, "win32")).toBe("C:\\Users\\Ann\\AppData\\Roaming\\wisp");
  expect(clientFolder({ XDG_CONFIG_HOME: "/tmp/x" }, "linux")).toBe("/tmp/x/wisp");
  using dir = tempDir();
  const made = deviceKey(dir.path);
  const path = join(dir.path, "device.key");
  chmodSync(path, 0o644);
  expect(() => deviceKey(dir.path, "linux")).toThrow("can be read by others");
  expect(deviceKey(dir.path, "win32").publicKey).toEqual(made.publicKey);
});

test("read and edit keep a CRLF file's endings, and a write or edit gives its diff", async () => {
  using dir = tempDir();
  const root = realRoot(dir.path);
  writeFileSync(join(root, "w.txt"), "one\r\ntwo\r\nthree\r\n");
  expect((await runTool(root, root, "read", { file_path: "w.txt" })).text).toBe(
    "     1\tone\n     2\ttwo\n     3\tthree",
  );
  const edited = await runTool(root, root, "edit", {
    file_path: "w.txt",
    old_string: "one\ntwo",
    new_string: "one\n2\nmore",
  });
  expect(readFileSync(join(root, "w.txt"), "utf8")).toBe("one\r\n2\r\nmore\r\nthree\r\n");
  expect(edited.change).toEqual({
    file: join(root, "w.txt"),
    created: false,
    hunks: [{ oldStart: 1, oldLines: 3, newStart: 1, newLines: 4, lines: [" one", "-two", "+2", "+more", " three"] }],
  });
  await runTool(root, root, "write", { file_path: "w.txt", content: "a\nb\n" });
  expect(readFileSync(join(root, "w.txt"), "utf8")).toBe("a\r\nb\r\n");
  const created = await runTool(root, root, "write", { file_path: "n.txt", content: "x\ny\n" });
  expect(created.change).toEqual({
    file: join(root, "n.txt"),
    created: true,
    hunks: [{ oldStart: 0, oldLines: 0, newStart: 1, newLines: 2, lines: ["+x", "+y"] }],
  });
  expect(hunksOf("same\n", "same\n")).toEqual([]);
  const long = Array.from({ length: 20 }, (_, i) => `l${i}`);
  const changed = [...long];
  changed[10] = "X";
  expect(hunksOf(long.join("\n"), changed.join("\n"))).toEqual([
    {
      oldStart: 8,
      oldLines: 7,
      newStart: 8,
      newLines: 7,
      lines: [" l7", " l8", " l9", "-l10", "+X", " l11", " l12", " l13"],
    },
  ]);
});
