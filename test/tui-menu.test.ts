import { expect, test } from "bun:test";
import type { EventBody } from "../src/protocol.ts";
import { handle } from "../src/tui/input.ts";
import { key } from "../src/tui/keys.ts";
import { PLACEHOLDER } from "../src/tui/kitty.ts";
import { resolve } from "../src/tui/settings.ts";
import { osc52 } from "../src/tui/term.ts";
import { HOME, feed, opened, session, shot, testState } from "./support/tui.ts";

const click = (x: number, y: number, button: "left" | "right" = "left") => ({ type: "mouse" as const, button, release: false, x, y });
const press = (name: string, mods = {}) => ({ type: "key" as const, key: key(name, mods) });
const typeText = (text: string) => ({ type: "key" as const, key: key(text, { text }) });

function withTool(width = 90, height = 16, overrides: unknown = {}) {
  const state = testState(width, height, overrides);
  opened(state, session("s1", `${HOME}/x`, "tidy", 1));
  feed(state, "s1", [
    { type: "prompt", agent: "a1", text: "list it" },
    { type: "tool_call", agent: "a1", call: "c1", name: "Bash", title: "Bash: ls -la", input: { command: "ls -la" } },
    { type: "tool_result", agent: "a1", call: "c1", ok: true, text: "a\nb\nc" },
    { type: "message", agent: "a1", id: "m1", text: "Run this:\n\n```sh\nmake all\n```" },
    { type: "turn_ended", agent: "a1", reason: "completed" },
  ] as EventBody[]);
  return state;
}

const rowOf = (state: ReturnType<typeof testState>, needle: string) => shot(state).grid.rows().findIndex((r) => r.includes(needle));
const colOf = (state: ReturnType<typeof testState>, needle: string) => shot(state).grid.rows()[rowOf(state, needle)]!.indexOf(needle);

test("right-click on a tool call: its actions with their keys, keyboard and letters, then it closes", () => {
  const state = withTool();
  const y = rowOf(state, "Bash: ls -la");
  handle(state, click(40, y, "right"));
  expect(state.menu?.items.map((i) => i.label)).toEqual(["expand", "show all", "copy command", "copy output"]);
  const s = shot(state);
  expect(s.text).toMatchSnapshot();
  expect(s.grid.roleOf(" expand")).toBe("onAccent/accent");
  expect(s.grid.roleOf("ctrl+o")).toBe("onAccent/accent");
  expect(s.grid.roleOf("show all")).toBe("text/surface");
  handle(state, press("down"));
  expect(state.menu!.selected).toBe(1);
  handle(state, typeText("c"));
  expect(state.menu!.selected).toBe(2);
  handle(state, typeText("c"));
  expect(state.menu!.selected).toBe(3);
  const effects = handle(state, press("enter"));
  expect(effects).toEqual([{ kind: "copy", text: "a\nb\nc" }]);
  expect(state.menu).toBeUndefined();
  expect(state.notice?.text).toBe("copied 3 lines");
  handle(state, click(40, y, "right"));
  handle(state, typeText("e"));
  expect(state.views.get("s1")!.expanded.has("c1")).toBe(true);
  handle(state, click(40, y, "right"));
  expect(state.menu?.items[0]!.label).toBe("collapse");
  handle(state, press("escape"));
  expect(state.menu).toBeUndefined();
});

test("the menu takes every click: outside closes it without clicking through; it stays on screen", () => {
  const state = withTool();
  const y = rowOf(state, "Bash: ls -la");
  handle(state, click(89, 15, "right"));
  const g = shot(state).grid;
  const rows = g.rows();
  expect(rows[15]).toMatch(/ keys +f1 $/);
  expect(rows[13]).toMatch(/ new session +ctrl\+n $/);
  expect(g.roles()[13]).toContain("onAccent/accent@");
  expect(g.roles()[15]).toContain("text/surface@");
  handle(state, click(40, y));
  expect(state.menu).toBeUndefined();
  expect(state.views.get("s1")!.expanded.has("c1")).toBe(false);
  handle(state, click(40, y, "right"));
  handle(state, click(2, rowOf(state, "tidy")));
  expect(state.menu).toBeUndefined();
});

test("the keys overlay takes clicks too: a click closes it and reaches nothing under it", () => {
  const state = withTool();
  opened(state, session("s2", `${HOME}/x`, "other", 2));
  state.open = "s1";
  handle(state, press("f1"));
  expect(state.help).toBe(true);
  const effects = handle(state, click(3, 2));
  expect(state.help).toBe(false);
  expect(effects).toEqual([]);
  expect(state.open).toBe("s1");
});

test("a message offers copy text, and copy code on its code block; a prompt offers copy", () => {
  const state = withTool();
  handle(state, click(40, rowOf(state, "Run this"), "right"));
  expect(state.menu?.items.map((i) => i.label)).toEqual(["copy text"]);
  handle(state, press("escape"));
  handle(state, click(40, rowOf(state, "make all"), "right"));
  expect(state.menu?.items.map((i) => i.label)).toEqual(["copy text", "copy code"]);
  expect(handle(state, typeText("c")).length).toBe(0);
  expect(handle(state, press("enter"))).toEqual([{ kind: "copy", text: "make all" }]);
  handle(state, click(40, rowOf(state, "list it"), "right"));
  expect(handle(state, press("enter"))).toEqual([{ kind: "copy", text: "list it" }]);
});

test("empty space offers new session, the sidebar and the keys; a copy too large says so", () => {
  const state = withTool(90, 16, { layout: { copyMaxBytes: 4 } });
  handle(state, click(60, 9, "right"));
  expect(state.menu?.items.map((i) => i.label)).toEqual(["new session", "hide sidebar", "keys"]);
  handle(state, typeText("h"));
  expect(state.sidebar).toBe(false);
  handle(state, click(40, rowOf(state, "Bash: ls -la"), "right"));
  handle(state, typeText("c"));
  expect(handle(state, typeText("c"))).toEqual([]);
  handle(state, click(40, rowOf(state, "Bash: ls -la"), "right"));
  expect(handle(state, press("up"))).toEqual([]);
  expect(handle(state, press("enter"))).toEqual([]);
  expect(state.notice).toMatchObject({ text: "too large to copy: 1 kB, the limit is 1 kB", role: "warn" });
  expect(osc52("hi")).toBe("\x1b]52;c;aGk=\x07");
});

test("copy actions bind to keys and act on the last item", () => {
  const state = withTool(90, 16, { keys: { copyOutput: "alt+y", copyCode: "alt+k" } });
  expect(handle(state, press("y", { alt: true }))).toEqual([{ kind: "copy", text: "a\nb\nc" }]);
  expect(handle(state, press("k", { alt: true }))).toEqual([{ kind: "copy", text: "make all" }]);
});

test("rename from a session's menu or F2: edited in its row; enter saves, escape drops", () => {
  const state = withTool();
  const y = rowOf(state, "tidy");
  handle(state, click(3, y, "right"));
  expect(state.menu?.items.map((i) => i.label)).toEqual(["open", "rename"]);
  handle(state, typeText("r"));
  expect(state.renaming?.editor.text).toBe("tidy");
  for (const c of " up") handle(state, typeText(c));
  handle(state, press("left"));
  const s = shot(state);
  expect(s.text).toMatchSnapshot();
  expect(s.grid.cursor).toEqual({ x: colOf(state, "tidy up") + 6, y });
  expect(s.grid.roleOf("tidy up")).toBe("text");
  expect(handle(state, press("enter"))).toEqual([{ kind: "rename", session: "s1", title: "tidy up" }]);
  expect(state.renaming).toBeUndefined();
  handle(state, press("f2"));
  expect(state.renaming?.session).toBe("s1");
  handle(state, typeText("!"));
  expect(handle(state, press("escape"))).toEqual([]);
  expect(state.renaming).toBeUndefined();
  expect(state.editor.text).toBe("");
});

test("an untitled session shows a dim placeholder from the theme strings", () => {
  const state = testState(90, 10, { theme: { strings: { untitled: "(untitled)" } } });
  opened(state, session("s1", `${HOME}/x`, "", 1));
  expect(shot(state).text).toContain("▌ (untitled)");
  expect(shot(state).grid.roleOf("(untitled)")).toBe("textMute");
  expect(resolve({ menu: { tool: ["expand", "explode"] } }).problems).toEqual(['bad value for menu.tool: ["expand","explode"]']);
});

test("a call denied by a rule reads as denied with the reason, in warn, not as a failure", () => {
  const state = testState(90, 10, { layout: { sidebarShown: false } });
  opened(state, session("s1", `${HOME}/x`, "x", 1));
  feed(state, "s1", [
    { type: "prompt", agent: "a1", text: "go" },
    { type: "tool_call", agent: "a1", call: "c1", name: "Bash", title: "Bash: rm -rf /", input: { command: "rm -rf /" } },
    { type: "tool_result", agent: "a1", call: "c1", ok: false, text: "Permission denied by rule", denied: { reason: "matches deny rule Bash(rm:*)" } },
  ]);
  const s = shot(state);
  expect(s.text).toContain("▶ Bash: rm -rf /   denied: matches deny rule Bash(rm:*)");
  expect(s.grid.roleOf("denied:")).toBe("warn");
  expect(s.grid.roleOf("Bash: rm")).toBe("textDim");
  expect(s.grid.roleOf("▶")).toBe("warn");
});

test("an image: summarised by its size, indented like expanded content, a blank row after, a menu to open or copy it", () => {
  const { summary } = require("../src/tui/summaries.ts") as typeof import("../src/tui/summaries.ts");
  const g = { plus: "+", minus: "−", times: "×" };
  const png = { path: "/tmp/a.png", mime: "image/png" };
  expect(summary("Read", {}, "", g, [{ ...png, width: 865, height: 345 }])).toBe("image 865×345");
  expect(summary("Read", {}, "", g, [png])).toBe("image");
  expect(summary("Read", {}, "", g, [png, png])).toBe("2 images");
  for (const tool of ["Read", "Bash", "Grep", "Glob", "Other"]) expect(summary(tool, {}, " \n", g)).toBe("");

  const state = testState(110, 30, { layout: { sidebarShown: false } });
  opened(state, session("s1", `${HOME}/x`, "x", 1));
  state.graphics = { supported: true, cell: { width: 9, height: 18 }, files: new WeakMap() };
  feed(state, "s1", [
    { type: "prompt", agent: "a1", text: "look" },
    { type: "tool_call", agent: "a1", call: "c1", name: "Read", title: "Read shot.png", input: { file_path: "/tmp/shot.png" } },
    { type: "tool_result", agent: "a1", call: "c1", ok: true, text: "", images: [{ path: "/tmp/shot.png", mime: "image/png", width: 1920, height: 1080 }] },
    { type: "tool_call", agent: "a1", call: "c2", name: "Bash", title: "Bash: ls", input: { command: "ls" } },
  ]);
  const rows = shot(state).grid.rows();
  const head = rows.findIndex((r) => r.includes("Read shot.png"));
  expect(rows[head]).toContain("▶ Read shot.png   image 1920×1080");
  const images = rows.map((r, i) => (r.includes(PLACEHOLDER) ? i : -1)).filter((i) => i !== -1);
  expect(images).toHaveLength(14);
  expect(images[0]).toBe(head + 1);
  expect(rows[head + 1]!.indexOf(PLACEHOLDER)).toBe(rows[head]!.indexOf("Read"));
  expect(rows[images.at(-1)! + 1]!.trim()).toBe("");
  expect(rows[images.at(-1)! + 2]).toContain("Bash: ls");
  handle(state, click(10, images[3]!, "right"));
  expect(state.menu?.items.map((i) => i.label)).toEqual(["open", "copy path"]);
  expect(handle(state, press("enter"))).toEqual([{ kind: "openFile", path: "/tmp/shot.png" }]);
  handle(state, click(10, images[3]!, "right"));
  expect(handle(state, typeText("c"))).toEqual([{ kind: "copy", text: "/tmp/shot.png" }]);
});

test("a core of another build shows a lasting warning in the status line", () => {
  const state = testState(110, 10, { layout: { sidebarShown: false } });
  state.staleCore = true;
  const s = shot(state);
  expect(s.line(9)).toContain("core is older than this UI   wisp restart");
  expect(s.grid.roleOf("core is older")).toBe("warn");
  const narrow = testState(40, 10, { layout: { sidebarShown: false } });
  narrow.staleCore = true;
  expect(shot(narrow).line(9)).toContain("core is older than this UI");
});
