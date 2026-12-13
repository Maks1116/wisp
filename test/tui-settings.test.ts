import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULTS } from "../src/tui/defaults.ts";
import { handle } from "../src/tui/input.ts";
import { key } from "../src/tui/keys.ts";
import { configPath, defaultsToml, load, resolve, watchConfig } from "../src/tui/settings.ts";
import { openSettings } from "../src/tui/settings-screen.ts";
import { configProblems } from "../src/tui/state.ts";
import { tempDir } from "./support/harness.ts";
import { opened, session, shot, testState } from "./support/tui.ts";
import { sessionState } from "./support/tui-pickers.ts";

const MAIN = join(import.meta.dir, "..", "src", "main.ts");

test("wisp ui --print-defaults prints the defaults object, and it parses back to the same", async () => {
  const proc = Bun.spawn([process.execPath, MAIN, "ui", "--print-defaults"], { stdout: "pipe" });
  const out = await new Response(proc.stdout).text();
  expect(await proc.exited).toBe(0);
  expect(out).toBe(defaultsToml());
  expect(Bun.TOML.parse(out)).toEqual(DEFAULTS);
  expect(resolve(Bun.TOML.parse(out)).problems).toEqual([]);
});

test("the config path follows XDG_CONFIG_HOME", () => {
  expect(configPath({ XDG_CONFIG_HOME: "/x" })).toBe("/x/wisp/config.toml");
  expect(configPath({})).toEndWith("/.config/wisp/config.toml");
});

test("an override changes a colour, a glyph, a key and the status line's segments", () => {
  const { settings, problems } = resolve({
    theme: { colors: { warn: "#123456", accent: "none" }, glyphs: { waiting: "!!", spinner: ["a", "b"] } },
    layout: { status: ["folder", "model"], sidebar: "right" },
    keys: { toggleSidebar: "ctrl+s", answerAllow: ["Y", "enter"] },
  });
  expect(problems).toEqual([]);
  expect(settings.colors.warn).toBe("#123456");
  expect(settings.colors.accent).toBe("none");
  expect(settings.colors.error).toBe(DEFAULTS.theme.colors.error);
  expect(settings.glyphs.waiting).toBe("!!");
  expect(settings.keys.toggleSidebar).toEqual(["ctrl+s"]);
  expect(settings.bindings.get("ctrl+s")).toEqual(["toggleSidebar", "saveNote"]);
  expect(settings.bindings.get("ctrl+b")).toBeUndefined();
  expect(settings.bindings.get("enter")).toEqual(["send", "answerAllow"]);

  const state = testState(110, 20, { layout: { status: ["folder", "model"] }, keys: { toggleSidebar: "ctrl+s" } });
  opened(state, session("s1", state.cwd, "t", 1));
  const status = shot(state).line(19);
  expect(status.indexOf("~/Projects/wisp")).toBeLessThan(status.indexOf("opus-4-5"));
  handle(state, { type: "key", key: key("s", { ctrl: true }) });
  expect(state.sidebar).toBe(false);
});

test("cost and tokens are left out of the bar by default and drawn when listed", () => {
  expect(DEFAULTS.layout.status).not.toContain("cost");
  expect(DEFAULTS.layout.status).not.toContain("tokens");
  const state = sessionState(100, 24);
  expect(shot(state).line(23)).not.toContain("tokens");
  state.settings.layout.status = ["model", "cost", "tokens"];
  expect(shot(state).line(23)).toEndWith("sonnet    $0.0010   8 tokens");
});

test("unknown keys and bad values are reported and left at their defaults", () => {
  const { settings, problems } = resolve({
    theme: { colors: { warn: "yellow", shiny: "#ffffff" }, extra: 1 },
    layout: { sidebarWidth: -3, status: ["model", "weather"] },
    keys: { send: "ctrl+nothing", fly: "f" },
    other: true,
  });
  expect(problems.sort()).toEqual(
    [
      "unknown key other",
      "unknown key theme.extra",
      'bad value for theme.colors.warn: "yellow"',
      "unknown key theme.colors.shiny",
      "bad value for layout.sidebarWidth: -3",
      'bad value for layout.status: ["model","weather"]',
      'bad value for keys.send: "ctrl+nothing"',
      "unknown key keys.fly",
    ].sort(),
  );
  expect(settings.colors.warn).toBe(DEFAULTS.theme.colors.warn);
  expect(settings.layout.sidebarWidth).toBe(28);
  expect(settings.keys.send).toEqual(["enter"]);
});

test("a broken file says what is wrong and gives the defaults. A missing one is quiet", () => {
  using dir = tempDir();
  const path = join(dir.path, "wisp", "config.toml");
  expect(load(path).problems).toEqual([]);
  mkdirSync(join(dir.path, "wisp"));
  writeFileSync(path, "[theme.colors\nwarn = ");
  const { settings, problems } = load(path);
  expect(problems).toHaveLength(1);
  expect(problems[0]).toContain("so the defaults apply");
  expect(settings.colors.warn).toBe(DEFAULTS.theme.colors.warn);
});

test("problems are a short notice that fades, and the settings screen lists each one", () => {
  const state = testState(110, 24);
  expect(configProblems(state, ["unknown key keys.fly", "layout.sidebarWidth should be a number"])).toBe(true);
  let s = shot(state);
  expect(s.line(23)).toContain("config file: 2 problems   /settings - see");
  expect(s.line(23)).not.toContain("keys.fly");
  expect(s.grid.roleOf("config file: 2 problems")).toBe("warn");
  state.now += 6000;
  expect(shot(state).line(23)).not.toContain("config");
  openSettings(state, []);
  s = shot(state);
  expect(s.text).toContain("config: unknown key keys.fly");
  expect(s.text).toContain("config: layout.sidebarWidth should be a number");
  expect(s.grid.roleOf("config: unknown")).toBe("warn");
  expect(configProblems(state, [])).toBe(false);
  expect(shot(state).text).not.toContain("keys.fly");
});

test("saving the file, even by replacing it, calls back so the UI re-applies it", async () => {
  using dir = tempDir();
  const path = join(dir.path, "config.toml");
  let calls = 0;
  const stop = watchConfig(path, () => calls++);
  writeFileSync(join(dir.path, "other.txt"), "x");
  writeFileSync(join(dir.path, "config.toml.tmp"), '[theme.colors]\nwarn = "#000000"\n');
  await Bun.sleep(20);
  (await import("node:fs")).renameSync(join(dir.path, "config.toml.tmp"), path);
  for (let i = 0; i < 50 && !calls; i++) await Bun.sleep(10);
  stop();
  expect(calls).toBe(1);
  expect(load(path).settings.colors.warn).toBe("#000000");
});

test("a settings folder that does not exist yet is picked up when it is created", async () => {
  using dir = tempDir();
  const path = join(dir.path, "config", "wisp", "config.toml");
  let calls = 0;
  const stop = watchConfig(path, () => calls++);
  mkdirSync(join(dir.path, "config"));
  await Bun.sleep(30);
  mkdirSync(join(dir.path, "config", "wisp"));
  await Bun.sleep(30);
  writeFileSync(path, '[layout]\nstatusSpan = "full"\n');
  for (let i = 0; i < 100 && !calls; i++) await Bun.sleep(10);
  stop();
  expect(calls).toBeGreaterThan(0);
  expect(load(path).settings.layout.statusSpan).toBe("full");
  expect(resolve({ layout: { statusSpan: "wide" } }).problems).toEqual(['bad value for layout.statusSpan: "wide"']);
});

test("[profiles] tables belong to the core and the settings screen writes them: no problem", () => {
  expect(
    resolve({ profiles: { work: { dir: "~/.claude-work", label: "Work" }, spare: { dir: "~/.claude-spare" } } })
      .problems,
  ).toEqual([]);
});

test("[agent] belongs to the core: accepted without complaint, and shown commented out in the defaults", () => {
  expect(resolve({ agent: { model: "opus", effort: 3, whatever: true } }).problems).toEqual([]);
  expect(defaultsToml()).toContain("\n# [agent]\n# model = ");
});
