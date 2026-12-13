import { afterEach, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clipboardPicture, missingTool } from "../src/tui/clipboard.ts";
import { canSuspend, claudeHere, endSignals, uiTarget } from "../src/tui/platform.ts";
import { configPath } from "../src/tui/settings.ts";
import { tinyPng } from "./support/fake.ts";

const dirs: string[] = [];
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), "wisp-windows-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

test("on Windows the UI's settings file sits with the device key in %APPDATA%\\wisp", () => {
  expect(configPath({ APPDATA: "C:\\Users\\ann\\AppData\\Roaming" }, "win32")).toBe(
    "C:\\Users\\ann\\AppData\\Roaming\\wisp\\config.toml",
  );
  expect(configPath({ APPDATA: "C:\\x", XDG_CONFIG_HOME: "/cfg" }, "win32")).toBe("\\cfg\\wisp\\config.toml");
  expect(configPath({ XDG_CONFIG_HOME: "/cfg" }, "linux")).toBe("/cfg/wisp/config.toml");
});

test("wisp opens the paired cores on Windows, the local core elsewhere, and the first-run screen when there is nothing", () => {
  expect(uiTarget([], "linux")).toEqual({ local: true });
  expect(uiTarget([], "linux", true)).toEqual({ firstRun: true, local: true });
  expect(uiTarget(["bob"], "linux", true)).toEqual({ local: true });
  expect(uiTarget(["bob"], "win32")).toEqual({ core: "bob", others: [] });
  expect(uiTarget(["bob", "work"], "win32")).toEqual({ core: "bob", others: ["work"] });
  expect(uiTarget([], "win32")).toEqual({ firstRun: true, local: false });
  // Forgetting the last computer opens the first-run screen with Claude here offered where it runs.
  expect(claudeHere("linux")).toBe(true);
  expect(claudeHere("win32")).toBe(false);
});

test("a Windows console ends the UI on ctrl+c, ctrl+break or closing, and has no ctrl+z", () => {
  expect(Object.keys(endSignals("win32"))).toEqual(["SIGINT", "SIGBREAK", "SIGHUP"]);
  expect(Object.keys(endSignals("linux"))).toContain("SIGQUIT");
  expect(canSuspend("win32")).toBe(false);
  expect(canSuspend("linux")).toBe(true);
});

test("on Windows the clipboard's picture comes from Windows PowerShell through a temporary PNG, and never from wl-paste", async () => {
  const bin = temp();
  const tmp = temp();
  const png = join(bin, "clip.png");
  writeFileSync(png, tinyPng());
  const shell = join(bin, "powershell.exe");
  writeFileSync(join(bin, "wl-paste"), `#!/bin/sh\ncat '${png}'\n`);
  chmodSync(join(bin, "wl-paste"), 0o755);
  expect(await clipboardPicture({ PATH: bin, TEMP: tmp }, "win32")).toBe("missing");
  expect(missingTool("win32")).toBe("pasting a picture needs Windows PowerShell (powershell.exe) on the PATH");
  writeFileSync(
    shell,
    `#!/bin/sh\nfor a; do s="$a"; done\ncase "$s" in *"Get-Clipboard -Format Image"*) ;; *) exit 9 ;; esac\nto=$(printf '%s' "$s" | sed "s/.*Save('\\([^']*\\)'.*/\\1/")\ncp '${png}' "$to"\n`,
  );
  chmodSync(shell, 0o755);
  expect(await clipboardPicture({ PATH: bin, TEMP: tmp }, "win32")).toEqual(new Uint8Array(tinyPng()));
  expect(readdirSync(tmp)).toEqual([]);
  writeFileSync(shell, `#!/bin/sh\nexit 3\n`);
  expect(await clipboardPicture({ PATH: bin, TEMP: tmp }, "win32")).toBe("none");
});
