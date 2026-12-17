import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SessionInfo } from "../src/protocol.ts";
import { readTrayConfig } from "../src/tray/config.ts";
import { argb, iconPixels } from "../src/tray/icon.ts";
import { act, menu, needsYou, relayPage, type TrayState, tooltip } from "../src/tray/model.ts";
import { hasDesktop, startTray } from "../src/tray/start.ts";
import { browserCommand, selfCommand, terminalCommand } from "../src/tray/terminal.ts";
import {
  MF_CHECKED,
  MF_GRAYED,
  MF_POPUP,
  MF_SEPARATOR,
  menuPlan,
  notifyData,
  windowClass,
} from "../src/tray/windows-plan.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), "wisp-tray-"));
  dirs.push(d);
  return d;
};

const session = (id: string, title: string, waiting = false): SessionInfo => ({
  id,
  cwd: `/home/ann/${id}`,
  title,
  createdAt: 1,
  updatedAt: 1,
  agents: [{ agent: "a1", backend: "claude", state: "idle", waiting }],
});
const state = (over: Partial<TrayState> = {}): TrayState => ({
  sessions: [session("s1", "fix the parser", true), session("s2", "")],
  workers: [],
  remote: { listen: "0.0.0.0:7420", listening: true },
  ...over,
});

test("the tray says how many sessions there are and how many need you, and lists those first", () => {
  expect(tooltip(state())).toBe("wisp: 2 sessions, 1 needs you");
  expect(tooltip(state({ sessions: [session("s2", "")] }))).toBe("wisp: 1 session");
  expect(needsYou(state())).toBe(true);
  expect(
    menu(
      state({ workers: [{ name: "box", os: "win32", root: "C:\\p", device: "d" }], web: "https://relay.example/" }),
    ).map((r) => [r.id, r.label, r.toggle, r.enabled]),
  ).toEqual([
    ["session:s1", "fix the parser needs you", undefined, undefined],
    ["sep1", "", undefined, undefined],
    ["open", "Open wisp", undefined, undefined],
    ["browser", "Open in browser", undefined, undefined],
    ["remote", "Remote access", true, undefined],
    ["workers", "Computers: box", undefined, false],
    ["sep2", "", undefined, undefined],
    ["quit", "Quit wisp", undefined, undefined],
  ]);
  expect(menu(state()).at(-1)?.children?.[0]).toEqual({ id: "quit-confirm", label: "Stop wisp and end every session" });
});

test("each row does what it says: open, the browser, remote access as the settings screen does, and quit only once confirmed", () => {
  expect(act(state(), "session:s1")).toEqual({ kind: "open", session: "s1" });
  expect(act(state(), "open")).toEqual({ kind: "open" });
  expect(act(state({ web: "http://127.0.0.1:7430/" }), "browser")).toEqual({
    kind: "url",
    url: "http://127.0.0.1:7430/",
  });
  expect(act(state(), "remote")).toEqual({
    kind: "request",
    request: { type: "set_config", edit: { table: "remote", key: "listen", unset: true } },
  });
  expect(act(state({ remote: { listening: false }, lastListen: "127.0.0.1:9" }), "remote")).toEqual({
    kind: "request",
    request: { type: "set_config", edit: { table: "remote", key: "listen", value: "127.0.0.1:9" } },
  });
  expect(act(state(), "quit")).toBeUndefined();
  expect(act(state(), "workers")).toBeUndefined();
  expect(act(state(), "quit-confirm")).toEqual({ kind: "request", request: { type: "shutdown" } });
  expect(relayPage("wss://relay.example:8443/c/ab")).toBe("https://relay.example:8443/");
});

test("Open wisp picks [core] terminal, then $TERMINAL, then kitty first of the known ones, and on Windows Windows Terminal", () => {
  const ui = ["wisp", "ui"];
  const on = (names: string[]) => (n: string) => (names.includes(n) ? `/usr/bin/${n}` : undefined);
  expect(
    terminalCommand(ui, { configured: "foot", env: { TERMINAL: "xterm" }, platform: "linux", which: on(["foot"]) }),
  ).toEqual(["/usr/bin/foot", "wisp", "ui"]);
  expect(terminalCommand(ui, { env: { TERMINAL: "alacritty" }, platform: "linux", which: on([]) })).toEqual([
    "alacritty",
    "-e",
    "wisp",
    "ui",
  ]);
  expect(terminalCommand(ui, { env: {}, platform: "linux", which: on(["xterm", "kitty", "gnome-terminal"]) })).toEqual([
    "/usr/bin/kitty",
    "wisp",
    "ui",
  ]);
  expect(terminalCommand(ui, { env: {}, platform: "linux", which: on(["gnome-terminal"]) })).toEqual([
    "/usr/bin/gnome-terminal",
    "--",
    "wisp",
    "ui",
  ]);
  expect(terminalCommand(ui, { env: {}, platform: "linux", which: on([]) })).toBeUndefined();
  expect(
    terminalCommand(ui, { env: {}, platform: "win32", which: (n) => (n === "wt.exe" ? "C:\\wt.exe" : undefined) }),
  ).toEqual(["C:\\wt.exe", "new-tab", "wisp", "ui"]);
  expect(terminalCommand(ui, { env: {}, platform: "win32", which: () => undefined })).toEqual([
    "cmd.exe",
    "/c",
    "start",
    "wisp",
    "wisp",
    "ui",
  ]);
  expect(browserCommand("http://x/", "win32")).toEqual(["explorer.exe", "http://x/"]);
  expect(selfCommand("/usr/bin/bun", "/w/src/main.ts")).toEqual(["/usr/bin/bun", "/w/src/main.ts"]);
  expect(selfCommand("C:\\wisp.exe", "B:\\~BUN\\root\\wisp.exe")).toEqual(["C:\\wisp.exe"]);
});

test("[core] tray and terminal are checked, and the tray starts only on a desktop, never on a headless machine", () => {
  const dir = temp();
  const file = join(dir, "config.toml");
  expect(readTrayConfig(file)).toEqual({ tray: true, yolo: false, problems: [] });
  writeFileSync(file, `[core]\ntray = "yes"\nterminal = "kitty"\nother = 1\nyolo = 1\n`);
  expect(readTrayConfig(file)).toEqual({
    tray: true,
    terminal: "kitty",
    yolo: false,
    problems: ["core.tray should be true or false", "unknown key core.other", "core.yolo should be true or false"],
  });
  writeFileSync(file, `[core]\nyolo = true\n`);
  expect(readTrayConfig(file).yolo).toBe(true);
  expect(hasDesktop({ DBUS_SESSION_BUS_ADDRESS: "unix:path=/x", WAYLAND_DISPLAY: "wayland-0" }, "linux")).toBe(true);
  expect(hasDesktop({ DISPLAY: ":0" }, "linux")).toBe(false);
  expect(hasDesktop({ DBUS_SESSION_BUS_ADDRESS: "unix:path=/x" }, "linux")).toBe(false);
  expect(hasDesktop({}, "darwin")).toBe(false);
  const notes: string[] = [];
  writeFileSync(file, `[core]\ntray = false\n`);
  startTray({
    config: file,
    socket: "/nowhere",
    note: (l) => notes.push(l),
    env: { DBUS_SESSION_BUS_ADDRESS: "unix:path=/x", DISPLAY: ":0" },
    platform: "linux",
  }).stop();
  startTray({
    config: join(dir, "none.toml"),
    socket: "/nowhere",
    note: (l) => notes.push(l),
    env: {},
    platform: "linux",
  }).stop();
  expect(notes).toEqual([]);
});

test("the icon gains a warn dot while a session waits, and goes to the tray as ARGB", () => {
  const idle = iconPixels(32, false);
  const waiting = iconPixels(32, true);
  const corner = (px: Uint8Array) => [...px.subarray((28 * 32 + 28) * 4, (28 * 32 + 28) * 4 + 4)];
  expect(corner(waiting)).toEqual([0xf2, 0xc4, 0x5a, 255]);
  expect(corner(idle)).not.toEqual(corner(waiting));
  expect(idle[3]).toBe(0);
  expect([...argb(new Uint8Array([1, 2, 3, 4]))]).toEqual([4, 1, 2, 3]);
});

test("on Windows the menu becomes AppendMenuW calls with a submenu, and the structs have their 64-bit layout", () => {
  const plan = menuPlan(menu(state({ remote: { listen: "0.0.0.0:1", listening: true } })));
  expect(plan.calls.map((c) => [c.menu, c.flags, c.id, c.opens, c.text])).toEqual([
    [0, 0, 1, undefined, "fix the parser needs you"],
    [0, MF_SEPARATOR, 0, undefined, ""],
    [0, 0, 2, undefined, "Open wisp"],
    [0, MF_CHECKED, 3, undefined, "Remote access"],
    [0, MF_GRAYED, 4, undefined, "No other computer"],
    [0, MF_SEPARATOR, 0, undefined, ""],
    [1, 0, 5, undefined, "Stop wisp and end every session"],
    [0, MF_POPUP, 0, 1, "Quit wisp"],
  ]);
  expect(plan.ids.get(5)).toBe("quit-confirm");
  const n = notifyData(0x1234n, 7, 0x99n, "wisp: 2 sessions");
  expect([
    n.length,
    n.readUInt32LE(0),
    n.readBigUInt64LE(8),
    n.readUInt32LE(20),
    n.readUInt32LE(24),
    n.readBigUInt64LE(32),
    n.toString("utf16le", 40, 72),
  ]).toEqual([976, 976, 0x1234n, 7, 0x8001, 0x99n, "wisp: 2 sessions"]);
  const w = windowClass(1n, 2n, 3n);
  expect([w.length, w.readUInt32LE(0), w.readBigUInt64LE(8), w.readBigUInt64LE(24), w.readBigUInt64LE(64)]).toEqual([
    80,
    80,
    1n,
    2n,
    3n,
  ]);
});
