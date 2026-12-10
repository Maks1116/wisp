import { expect, test } from "bun:test";
import * as ed from "../src/tui/editor.ts";
import { handle } from "../src/tui/input.ts";
import { key } from "../src/tui/keys.ts";
import { feed, opened, session, testState } from "./support/tui.ts";

const at = (text: string, cursor = text.length): ed.Editor => ({ text, cursor });

test("insert, backspace and delete work on graphemes", () => {
  let e = ed.insert(ed.emptyEditor(), "a👍🏽中é");
  expect(e.cursor).toBe(e.text.length);
  e = ed.backspace(e);
  expect(e.text).toBe("a👍🏽中");
  e = ed.left(e);
  e = ed.backspace(e);
  expect(e.text).toBe("a中");
  e = ed.del(ed.lineStart(e));
  expect(e).toEqual({ text: "中", cursor: 0 });
  expect(ed.right(e).cursor).toBe(1);
});

test("word movement and deletion", () => {
  const e = at("one two  three");
  expect(ed.wordLeft(e).cursor).toBe(9);
  expect(ed.wordLeft(ed.wordLeft(e)).cursor).toBe(4);
  expect(ed.wordRight({ ...e, cursor: 3 }).cursor).toBe(7);
  expect(ed.deleteWordBack(e).text).toBe("one two  ");
  expect(ed.deleteWordBack(at("héllo wörld")).text).toBe("héllo ");
});

test("line start and end, and kill to either side, per line", () => {
  const e = at("first\nsecond line", 9);
  expect(ed.lineStart(e).cursor).toBe(6);
  expect(ed.lineEnd(e).cursor).toBe(17);
  expect(ed.deleteToStart(e)).toEqual({ text: "first\nond line", cursor: 6 });
  expect(ed.deleteToEnd(e)).toEqual({ text: "first\nsec", cursor: 9 });
  expect(ed.deleteToStart(at("a\nb", 2))).toEqual({ text: "ab", cursor: 1 });
});

test("layout wraps by cell width and puts the cursor on the next row at a full row's end", () => {
  const { rows, row, col } = ed.layout(at("abcd中e"), 4);
  expect(rows.map((r) => r.text)).toEqual(["abcd", "中e"]);
  expect([row, col]).toEqual([1, 3]);
  expect(ed.layout(at("abcd"), 4)).toMatchObject({ row: 1, col: 0 });
  expect(ed.layout(at("ab\ncd", 3), 10)).toMatchObject({ row: 1, col: 0 });
});

test("up and down move by visual row, keeping the column", () => {
  const e = at("abcdef\nxy", 5);
  expect(ed.vertical(e, 10, 1)!.cursor).toBe(9);
  expect(ed.vertical(e, 10, -1)).toBeUndefined();
  expect(ed.vertical(at("abcdefgh", 6), 4, -1)!.cursor).toBe(2);
});

test("Up at the first line walks this session's earlier prompts. Down comes back to the draft", () => {
  const state = testState();
  opened(state, session("s1", state.cwd, "t", 1));
  feed(state, "s1", [
    { type: "prompt", agent: "a1", text: "first" },
    { type: "turn_ended", agent: "a1", reason: "completed" },
    { type: "prompt", agent: "a1", text: "second" },
    { type: "turn_ended", agent: "a1", reason: "completed" },
  ]);
  state.editor = at("draft");
  handle(state, { type: "key", key: key("up") });
  expect(state.editor.text).toBe("second");
  handle(state, { type: "key", key: key("up") });
  expect(state.editor.text).toBe("first");
  handle(state, { type: "key", key: key("up") });
  expect(state.editor.text).toBe("first");
  handle(state, { type: "key", key: key("down") });
  handle(state, { type: "key", key: key("down") });
  expect(state.editor.text).toBe("draft");
});

test("keys edit through the bindings. Paste goes in verbatim", () => {
  const state = testState();
  for (const ch of "hi there") handle(state, { type: "key", key: key(ch, { text: ch }) });
  handle(state, { type: "key", key: key("w", { ctrl: true }) });
  expect(state.editor.text).toBe("hi ");
  handle(state, { type: "key", key: key("enter", { shift: true }) });
  handle(state, { type: "paste", text: "a\n\tb\x1b[A" });
  expect(state.editor.text).toBe("hi \na\n\tb[A");
  handle(state, { type: "key", key: key("u", { ctrl: true }) });
  expect(state.editor.text).toBe("hi \na\n");
});
