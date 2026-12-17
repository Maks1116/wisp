import { expect, test } from "bun:test";
import type { Profile } from "../src/protocol.ts";
import { DESCRIPTIONS } from "../src/tui/defaults.ts";
import { feed, shot } from "./support/tui.ts";
import { fakeBackend, press, send, sessionState, typeText } from "./support/tui-pickers.ts";

const PROFILES: Profile[] = [
  { id: "default", available: true, account: { organization: "Ann's Organization", plan: "max" } },
  { id: "spare", dir: "/home/ada/.claude-spare", available: false, reason: "not signed in" },
  { id: "work", dir: "/home/ada/.claude-work", label: "office", available: true },
];

function barred(profiles = PROFILES) {
  const state = sessionState(100, 24);
  state.profiles = profiles;
  const { backend, calls } = fakeBackend(state);
  const key = (name: string, mods = {}) => send(state, backend, press(name, mods));
  return { state, backend, calls, key };
}

test("down moves through a multi-line prompt first, then into the bar on its last line", async () => {
  const { state, key } = barred();
  state.editor = { text: "one\ntwo", cursor: 1 };
  await key("down");
  expect(state.editor.cursor).toBe(5);
  expect(state.barFocus).toBeUndefined();
  await key("down");
  expect(state.barFocus).toBe("model");
});

test("down through history comes back to the draft before it enters the bar", async () => {
  const { state, key } = barred();
  await key("up");
  expect(state.editor.text).toBe("hello");
  await key("down");
  expect(state.editor.text).toBe("");
  expect(state.barFocus).toBeUndefined();
  await key("down");
  expect(state.barFocus).toBe("model");
});

test("down with the slash list open still moves in the list", async () => {
  const { state, backend, key } = barred();
  await typeText(state, backend, "/");
  await key("down");
  expect(state.panel?.kind).toBe("slash");
  expect(state.panel?.selected).toBe(1);
  expect(state.barFocus).toBeUndefined();
});

test("left and right move between the pills that open something, drawn in the focus role", async () => {
  const { state, key } = barred();
  state.sidebar = false;
  feed(state, "s1", [{ type: "agent_mode", agent: "a1", mode: "plan" }]);
  await key("down");
  const s = shot(state);
  expect(s.line(23)).toMatchSnapshot();
  expect(s.grid.roleOf(" sonnet ")).toBe("onAccent/focus");
  expect(s.grid.roleOf(" Ann ")).toBe("onAccent/accent2");
  expect(s.grid.cursor).toBeNull();
  await key("right");
  expect(state.barFocus).toBe("profile");
  expect(shot(state).grid.roleOf(" Ann ")).toBe("onAccent/focus");
  await key("right");
  expect(state.barFocus).toBe("mode");
  await key("right");
  expect(state.barFocus).toBe("mode");
  await key("left");
  await key("left");
  await key("left");
  expect(state.barFocus).toBe("model");
});

test("with one profile the account pill is not a stop", async () => {
  const { state, key } = barred([PROFILES[0]!]);
  await key("down");
  await key("right");
  expect(state.barFocus).toBe("model");
});

test("enter opens the focused pill's picker and the prompt has focus again", async () => {
  const { state, key } = barred();
  await key("down");
  await key("enter");
  expect(state.panel?.kind).toBe("model");
  expect(state.barFocus).toBeUndefined();
  await key("escape");
  expect(state.panel).toBeUndefined();
  expect(shot(state).grid.cursor).not.toBeNull();
});

test("typing leaves the bar and is kept, and up or escape go back to the prompt", async () => {
  const { state, backend, key } = barred();
  await key("down");
  await typeText(state, backend, "h");
  expect(state.barFocus).toBeUndefined();
  expect(state.editor.text).toBe("h");
  state.editor = { text: "", cursor: 0 };
  await key("down");
  await key("up");
  expect(state.barFocus).toBeUndefined();
  await key("down");
  await key("escape");
  expect(state.barFocus).toBeUndefined();
});

test("ctrl+t switches to the next available account in config order, around the end", async () => {
  const { state, key, calls } = barred();
  await key("t", { ctrl: true });
  expect(calls).toEqual([{ profile: "work" }]);
  expect(state.notice?.text).toBe("profile: office");
  feed(state, "s1", [{ type: "agent_profile", agent: "a1", profile: "work" }]);
  await key("t", { ctrl: true });
  expect(calls.at(-1)).toEqual({ profile: "default" });
  const one = barred([PROFILES[0]!, PROFILES[1]!]);
  await one.key("t", { ctrl: true });
  expect(one.calls).toEqual([]);
  expect(one.state.notice?.text).toBe("no other account to switch to");
  expect(DESCRIPTIONS.nextProfile).toBe("next account");
});
