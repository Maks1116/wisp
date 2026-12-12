import { expect, test } from "bun:test";
import { infoArrived } from "../src/tui/settings-screen.ts";
import { notice } from "../src/tui/state.ts";
import { shot } from "./support/tui.ts";
import { press, send, typeText } from "./support/tui-pickers.ts";
import { INFO, opened } from "./support/tui-settings.ts";

const bottom = (text: string, n: number) => text.split("\n").slice(-n).join("\n");

test("a screen takes the whole pane: no prompt box and no bar, one dim line of keys at the bottom", async () => {
  const { state } = await opened(80, 24);
  infoArrived(state, structuredClone(INFO));
  const s = shot(state);
  expect(bottom(s.text, 3)).toMatchSnapshot();
  expect(s.text).not.toContain("─".repeat(20));
  expect(s.text).not.toContain("sonnet     ");
  expect(s.grid.roleOf("escape goes back")).toBe("textMute");
  expect(s.text.split("\n").length).toBe(24);
});

test("a notice and a connection in trouble still show on a screen, just above its keys", async () => {
  const { state } = await opened(80, 24);
  infoArrived(state, structuredClone(INFO));
  notice(state, "tablet is paired with a ticket");
  expect(bottom(shot(state).text, 2)).toMatchSnapshot();
  state.core = "home";
  state.connection = { state: "lost", retryAt: state.now + 3000, reason: "the core cannot be reached" };
  state.notice = undefined;
  expect(bottom(shot(state).text, 2)).toMatchSnapshot();
  state.connection = { state: "connected" };
  expect(bottom(shot(state).text, 2).split("\n")[0]).not.toContain("home");
});

test("typing on a screen never reaches the prompt, and the draft is there on return", async () => {
  const { state, backend } = await opened(80, 24);
  await send(state, backend, press("escape"));
  await typeText(state, backend, "half a prompt");
  await send(state, backend, press(",", { ctrl: true }));
  await typeText(state, backend, "zap 42?");
  await send(state, backend, press("backspace"));
  await send(state, backend, press("escape"));
  expect(state.settingsView).toBeUndefined();
  expect(state.editor).toEqual({ text: "half a prompt", cursor: 13 });
  await send(state, backend, press("f1"));
  expect(state.help).toBe(true);
  await send(state, backend, press("z"));
  expect(state.help).toBe(false);
  expect(state.editor).toEqual({ text: "half a prompt", cursor: 13 });
});

test("on a screen quit, suspend and the screens' own keys still work, and quitting says so above the keys", async () => {
  const { state, backend } = await opened(80, 24);
  infoArrived(state, structuredClone(INFO));
  expect(await send(state, backend, press("z", { ctrl: true }))).toEqual([{ kind: "suspend" }]);
  expect(await send(state, backend, press("c", { ctrl: true }))).toEqual([]);
  expect(bottom(shot(state).text, 2)).toContain("ctrl+c again to quit");
  expect(await send(state, backend, press("c", { ctrl: true }))).toEqual([{ kind: "quit" }]);
  expect(await send(state, backend, press(",", { ctrl: true }))).toEqual([]);
  expect(state.settingsView).toBeUndefined();
  expect(await send(state, backend, press("d", { ctrl: true }))).toEqual([{ kind: "quit" }]);
});
