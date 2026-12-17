import { expect, test } from "bun:test";
import type { Profile } from "../src/protocol.ts";
import { handle } from "../src/tui/input.ts";
import { key } from "../src/tui/keys.ts";
import type { State } from "../src/tui/state.ts";
import { geometry } from "../src/tui/views/frame.ts";
import { HOME, NOW, opened, session, shot, testState } from "./support/tui.ts";

const LIMITS = [
  { name: "five_hour", usedPercent: 28, resetsAt: NOW + 2 * 3600_000 },
  { name: "seven_day", usedPercent: 85, resetsAt: NOW + 3 * 86400_000 },
];
const PROFILE = {
  id: "default",
  account: { email: "ann@example.com", organization: "Ann's Organization", plan: "max" },
} as Profile;

function withUsage(width = 110, height = 20, overrides: Record<string, unknown> = {}, open = true): State {
  const state = testState(width, height, overrides);
  if (open) opened(state, session("s1", `${HOME}/Projects/wisp`, "rules", 1));
  state.profiles = [PROFILE];
  state.limits = { claude: LIMITS };
  return state;
}

const click = (state: State, x: number, y: number) =>
  handle(state, { type: "mouse", button: "left", release: false, x, y });
const wheel = (state: State, down: boolean) =>
  handle(state, { type: "mouse", button: down ? "wheelDown" : "wheelUp", release: false, x: 3, y: 2 });
const sidebarText = (state: State) =>
  shot(state)
    .grid.rows()
    .map((r) => r.slice(0, 27));

test("the sidebar pins the account's usage and settings at its bottom, and the bar leaves the usage out", () => {
  const state = withUsage();
  const open = shot(state);
  expect(open.text).toMatchSnapshot();
  const side = sidebarText(state);
  expect(side[16]).toContain("Ann  max");
  expect(side[17]).toContain("5h ━━━━━━━━━━ 72%");
  expect(side[18]).toContain("7d ");
  expect(side[19]).toContain("settings");
  expect(side[19]).toContain("ctrl+,");
  expect(open.text).not.toContain("ann@example.com");
  expect(open.line(19).slice(28)).not.toContain("5h");
  state.sidebar = false;
  const closed = shot(state);
  expect(closed.text).toMatchSnapshot();
  expect(closed.line(19)).toContain("5h ━━━━━━━━━━ 72%");
});

test("with no session shown, the default account's usage", () => {
  const state = withUsage(110, 20, {}, false);
  expect(sidebarText(state)[16]).toContain("Ann  max");
  expect(sidebarText(state)[17]).toContain("5h");
});

test("a short sidebar drops the usage first, then the rule, and keeps the settings row last", () => {
  const short = withUsage(110, 9);
  const rows = sidebarText(short);
  expect(rows.join("\n")).not.toContain("5h");
  expect(rows[8]).toContain("settings");
  expect(shot(short).line(8).slice(28)).toContain("5h");
  const tiny = sidebarText(withUsage(110, 6));
  expect(tiny[5]).toContain("settings");
  expect(tiny.join("\n")).not.toContain("──");
});

test("the settings row opens settings, the usage opens the account picker", () => {
  const state = withUsage();
  click(state, 3, 19);
  expect(state.settingsView).toBeDefined();
  const other = withUsage();
  click(other, 3, 17);
  expect(other.panel?.kind).toBe("profile");
});

test("a bar left with nothing is not drawn, and the prompt gets its row", () => {
  const state = withUsage(110, 20, { layout: { status: ["limits"] } });
  const g = geometry(state);
  expect(g.noBar).toBe(true);
  expect(g.prompt.y + g.prompt.height).toBe(20);
  expect(shot(state).line(19).slice(28)).toContain("›");
});

/** Many sessions, more than the list holds above the pinned rows. */
function crowded(): State {
  const state = withUsage(90, 16);
  for (let i = 2; i < 20; i++) state.sessions.push(session(`x${i}`, `${HOME}/f${i}`, `session ${i}`, 1 - i));
  return state;
}

test("the wheel scrolls the list above the pinned rows, marks what is hidden, and keeps its rows as the list changes", () => {
  const state = crowded();
  const list = geometry(state).sidebar!.list;
  expect(list).toBeLessThan(16);
  let rows = sidebarText(state);
  expect(rows[list - 1]).toContain("↓");
  expect(rows[0]).not.toContain("↑");
  for (let i = 0; i < 3; i++) wheel(state, true);
  rows = sidebarText(state);
  expect(rows[0]).toContain("↑");
  expect(rows[15]).toContain("settings");
  expect(state.views.get("s1")!.scroll.follow).toBe(true);
  const top = rows[1];
  state.sessions.push(session("new", `${HOME}/a-first`, "brand new", 99));
  expect(sidebarText(state)[1]).toBe(top);
});

test("stepping through sessions by key keeps the picked one in view", () => {
  const state = crowded();
  const list = geometry(state).sidebar!.list;
  for (let i = 0; i < 14; i++) {
    handle(state, { type: "key", key: key("down", { alt: true }) });
    const rows = sidebarText(state).slice(0, list);
    expect(rows.some((r) => r.includes("▌"))).toBe(true);
  }
});
