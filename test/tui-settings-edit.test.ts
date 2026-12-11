import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { infoArrived, profilesArrived } from "../src/tui/settings-screen.ts";
import { runWrite } from "../src/tui/settings-edit.ts";
import { launchEnv, NESTED, signInPlan } from "../src/tui/signin.ts";
import type { Effect } from "../src/tui/state.ts";
import { tempDir } from "./support/harness.ts";
import { shot } from "./support/tui.ts";
import { press, send, typeText } from "./support/tui-pickers.ts";
import { INFO, opened } from "./support/tui-settings.ts";

async function screen(width = 110, height = 44) {
  const o = await opened(width, height);
  infoArrived(o.state, structuredClone(INFO));
  const on = (id: string) => void (o.state.settingsView!.selected = id);
  const key = (name: string, mods = {}) => send(o.state, o.backend, press(name, mods));
  return { ...o, on, key };
}

const writes = (effects: Effect[]) => effects.flatMap((e) => (e.kind === "writeConfig" ? e.edits : []));

test("the agent's defaults open the same pickers, which write [agent] and leave the session alone", async () => {
  const { state, calls, on, key, backend } = await screen();
  on("agent.model");
  await key("enter");
  expect(state.panel).toMatchObject({ kind: "model", defaults: true, title: "Default model" });
  expect(state.panel!.rows!.find((r) => r.current)?.id).toBe("sonnet");
  await key("up");
  await key("left");
  const effects = await key("enter");
  expect(calls).toEqual([]);
  expect(writes(effects)).toEqual([{ table: "agent", key: "model", value: "opus" }, { table: "agent", key: "effort", value: "medium" }]);
  on("agent.mode");
  await key("enter");
  expect(state.panel?.kind).toBe("mode");
  await typeText(state, backend, "plan");
  expect(writes(await key("enter"))).toEqual([{ table: "agent", key: "mode", value: "plan" }]);
});

test("switch on limit toggles, and the switch order moves in place and is written as the list", async () => {
  const { state, on, key } = await screen();
  on("agent.switchOnLimit");
  expect(writes(await key("enter"))).toEqual([{ table: "agent", key: "switchOnLimit", value: false }]);
  on("order.default");
  const effects = await key("down", { shift: true });
  expect(writes(effects)).toEqual([{ table: "agent", key: "switchOrder", value: ["work", "default"] }]);
  using dir = tempDir();
  runWrite(state, effects[0] as Extract<Effect, { kind: "writeConfig" }>, join(dir.path, "config.toml"));
  expect(shot(state).text).toContain("switch order      1  acc 2\n                     2  Ann");
  expect(state.settingsView!.selected).toBe("order.default");
  expect(writes(await key("down", { shift: true }))).toEqual([]);
});

test("numbers step with left and right or are typed in place, and the account pill toggles its segment", async () => {
  const { on, key, state, backend } = await screen();
  on("layout.panelMaxRows");
  expect(writes(await key("right"))).toEqual([{ table: "layout", key: "panelMaxRows", value: 9 }]);
  await typeText(state, backend, "12");
  expect(shot(state).text).toContain("panelMaxRows      12");
  expect(writes(await key("enter"))).toEqual([{ table: "layout", key: "panelMaxRows", value: 12 }]);
  await typeText(state, backend, "4");
  await key("backspace");
  await typeText(state, backend, "x");
  expect(writes(await key("enter"))).toEqual([]);
  expect(state.notice?.text).toBe("a whole number, 0 or more");
  on("layout.account");
  const [edit] = writes(await key("enter"));
  expect(edit).toMatchObject({ table: "layout", key: "status" });
  expect((edit as { value: string[] }).value.slice(0, 3)).toEqual(["model", "profile", "account"]);
});

test("the prompt's padding steps as a number and its rule toggles, both written under [layout]", async () => {
  const { on, key } = await screen();
  on("layout.promptPadding");
  expect(writes(await key("right"))).toEqual([{ table: "layout", key: "promptPadding", value: 1 }]);
  on("layout.promptRule");
  expect(writes(await key("enter"))).toEqual([{ table: "layout", key: "promptRule", value: true }]);
});

test("About holds the facts: dim, marked rather than highlighted when selected, and enter copies", async () => {
  const { on, key, state } = await screen(110, 60);
  on("about.socket");
  const s = shot(state);
  expect(s.text).toContain("› socket            /run/user/1000/wisp.sock   enter copies");
  expect(s.grid.roleOf("socket")).toBe("textMute");
  expect(s.text).toContain("allow bypass      off   set when the core starts: wisp core --allow-bypass");
  expect(await key("enter")).toEqual([{ kind: "copy", text: "/run/user/1000/wisp.sock" }]);
});

test("adding an account asks for a name in place, writes its table, then offers to open Claude Code there", async () => {
  const { on, key, state, backend } = await screen(110, 16);
  on("account.add");
  await key("enter");
  await typeText(state, backend, "two words");
  expect(writes(await key("enter"))).toEqual([]);
  expect(state.notice?.text).toBe("a name takes letters, digits and dashes");
  for (let i = 0; i < 9; i++) await key("backspace");
  await typeText(state, backend, "travel");
  expect(shot(state).text).toMatchSnapshot();
  const effects = await key("enter");
  expect(writes(effects)).toEqual([{ table: "profiles.travel", key: "dir", value: "~/.claude-travel" }]);
  using dir = tempDir();
  runWrite(state, effects[0] as Extract<Effect, { kind: "writeConfig" }>, join(dir.path, "config.toml"));
  const s = shot(state).text;
  expect(s).toContain("acc 4             not signed in   CLAUDE_CONFIG_DIR=~/.claude-travel claude   profile travel");
  expect(s).toContain("open Claude Code in ~/.claude-travel to sign in there   enter opens it: /login, then exit");
  expect(await key("enter")).toEqual([{ kind: "signIn", profile: "travel", dir: "~/.claude-travel" }]);
});

test("a profile's label is renamed in place, a profile is removed after y, and one not signed in opens Claude Code", async () => {
  const { on, key, state, backend } = await screen();
  on("profile.work");
  await key("r");
  await typeText(state, backend, "office");
  expect(writes(await key("enter"))).toEqual([{ table: "profiles.work", key: "label", value: "office" }]);
  await key("r");
  expect(writes(await key("enter"))).toEqual([{ table: "profiles.work", key: "label", unset: true }]);
  await key("d");
  expect(shot(state).text).toContain("remove acc 2 from the config? its folder stays   y/n");
  expect(writes(await key("n"))).toEqual([]);
  await key("d");
  expect(writes(await key("y"))).toEqual([{ table: "profiles.work", drop: true }]);
  on("profile.default");
  await key("d");
  expect(state.settingsView!.confirm).toBeUndefined();
  expect(await key("s")).toEqual([]);
  on("profile.spare");
  expect(await key("s")).toEqual([{ kind: "signIn", profile: "spare", dir: "~/.claude-spare" }]);
});

test("Claude Code runs here only on the core's machine with claude on the path, else the command is shown", () => {
  const info = { ...structuredClone(INFO), configExists: true };
  const path = "/home/ada/.config/wisp/config.toml";
  const which = (name: string) => (name === "claude" ? "/usr/bin/claude" : null);
  const here = (p: string) => p === path;
  expect(signInPlan(info, path, which, "/home/ada/.claude-x", here)).toEqual({ run: "/usr/bin/claude" });
  const byHand = { byHand: "CLAUDE_CONFIG_DIR=/home/ada/.claude-x claude, then /login in it" };
  expect(signInPlan(info, "/elsewhere/config.toml", which, "/home/ada/.claude-x", () => true)).toEqual(byHand);
  expect(signInPlan(info, path, which, "/home/ada/.claude-x", () => false)).toEqual(byHand);
  expect(signInPlan({ ...info, configExists: false }, path, which, "/home/ada/.claude-x", here)).toEqual(byHand);
  expect(signInPlan(info, path, () => null, undefined, here)).toEqual({ byHand: "claude, then /login in it" });
});

test("Claude Code gets the folder and loses the parent session's variables", () => {
  const env = launchEnv({ PATH: "/bin", CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: "x", CLAUDE_CONFIG_DIR: "/other" }, "~/.claude-x", "/home/ada");
  expect(env).toEqual({ PATH: "/bin", CLAUDE_CONFIG_DIR: "/home/ada/.claude-x" });
  expect(launchEnv({ PATH: "/bin", CLAUDE_CONFIG_DIR: "/other" }, undefined)).toEqual({ PATH: "/bin" });
});

test("ctrl+z suspends, from the transcript and from the settings screen", async () => {
  const { key, state } = await screen();
  expect(await key("z", { ctrl: true })).toEqual([{ kind: "suspend" }]);
  state.settingsView = undefined;
  expect(await key("z", { ctrl: true })).toEqual([{ kind: "suspend" }]);
});


test("the variables stripped for Claude Code match the core's list", () => {
  const source = readFileSync(join(import.meta.dir, "../src/core/claude.ts"), "utf8");
  const list = /export const NESTED = \[([^\]]*)\]/.exec(source)?.[1];
  expect(list).toBeDefined();
  expect([...list!.matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort()).toEqual([...NESTED].sort());
});

test("pushes from the core win over what the screen patched in, and silence after a write is said", async () => {
  using dir = tempDir();
  const { state, key, on, backend } = await screen();
  on("account.add");
  await key("enter");
  await typeText(state, backend, "travel");
  const effects = await key("enter");
  state.now = 1000;
  runWrite(state, effects[0] as Extract<Effect, { kind: "writeConfig" }>, join(dir.path, "config.toml"));
  expect(state.profiles.map((p) => p.id)).toContain("travel");
  state.now = 2500;
  expect(shot(state).text).not.toContain("did not pick the change up");
  state.now = 3100;
  expect(shot(state).text).toContain("the core did not pick the change up: its log says why");
  profilesArrived(state, INFO.profiles);
  expect(state.profiles.map((p) => p.id)).toEqual(["default", "work", "spare"]);
  infoArrived(state, { ...structuredClone(INFO), defaults: { ...INFO.defaults, switchOnLimit: false } });
  const text = shot(state).text;
  expect(text).not.toContain("did not pick the change up");
  expect(text).not.toContain("travel   ");
  expect(text).toContain("switch on limit   off");
});
