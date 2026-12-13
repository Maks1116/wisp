import { expect, test } from "bun:test";
import type { EventBody } from "../src/protocol.ts";
import { DEFAULTS } from "../src/tui/defaults.ts";
import { type Hunk, hunkFrom } from "../src/tui/diff.ts";
import { HIGHLIGHT_MAX_LINES, highlight } from "../src/tui/highlight.ts";
import { handle } from "../src/tui/input.ts";
import { key } from "../src/tui/keys.ts";
import { codeBlock, markdown } from "../src/tui/markdown.ts";
import { summary } from "../src/tui/summaries.ts";
import { diffRows } from "../src/tui/views/expanded.ts";
import { feed, HOME, opened, session, shot, testState } from "./support/tui.ts";

const glyphs = DEFAULTS.theme.glyphs;
const roleOf = (lines: { text: string; style?: { fg?: string } }[][], needle: string) =>
  lines.flat().find((s) => s.text.includes(needle))?.style?.fg;

const TS = [
  "// greet a person",
  "export function greet(name: string): Greeting {",
  "  const n = 42; /* answer */",
  // biome-ignore lint/suspicious/noTemplateCurlyInString: TypeScript source to highlight
  "  return { text: `hi ${name}`, n, ok: true };",
  "}",
];

test("TypeScript tokens map to the code roles, and the rest keeps the base colour", () => {
  const lines = highlight(TS, "ts")!;
  expect(lines.map((l) => l.map((s) => s.text).join(""))).toEqual(TS);
  expect(roleOf(lines, "// greet")).toBe("codeComment");
  expect(roleOf(lines, "export")).toBe("codeKeyword");
  expect(roleOf(lines, "const")).toBe("codeKeyword");
  expect(roleOf(lines, "42")).toBe("codeNumber");
  expect(roleOf(lines, "/* answer */")).toBe("codeComment");
  // biome-ignore lint/suspicious/noTemplateCurlyInString: TypeScript source to highlight
  expect(roleOf(lines, "`hi ${name}`")).toBe("codeString");
  expect(roleOf(lines, "Greeting")).toBe("codeType");
  expect(roleOf(lines, "true")).toBe("codeNumber");
  expect(roleOf(lines, "greet(")).toBe("text");
});

test("Python, shell and JSON have their own comments and strings, and an unknown language stays plain", () => {
  const py = highlight(["def f(x):", '    """doc', '    still doc"""', "    return None  # nothing"], "py")!;
  expect(roleOf(py, "def")).toBe("codeKeyword");
  expect(roleOf(py, "still doc")).toBe("codeString");
  expect(roleOf(py, "# nothing")).toBe("codeComment");
  const sh = highlight(['if [ -n "$HOME" ]; then echo hi # say', "fi"], "bash")!;
  expect(roleOf(sh, "if")).toBe("codeKeyword");
  expect(roleOf(sh, '"$HOME"')).toBe("codeString");
  expect(roleOf(sh, "# say")).toBe("codeComment");
  const json = highlight(['{"a": 1, "b": [true, null]}'], "json")!;
  expect(roleOf(json, '"a"')).toBe("codeString");
  expect(roleOf(json, "null")).toBe("codeNumber");
  expect(highlight(["anything at all"], "klingon")).toBeUndefined();
  expect(codeBlock(["anything at all"], "klingon", 40, glyphs)[1]).toEqual([
    { text: "│ ", style: { fg: "border" } },
    { text: "anything at all", style: { fg: "text" } },
  ]);
});

test("a fenced block in a message is highlighted, wrapped lines keep their colours", () => {
  const state = testState(70, 14, { layout: { sidebarShown: false } });
  opened(state, session("s1", `${HOME}/x`, "x", 1));
  feed(state, "s1", [
    { type: "prompt", agent: "a1", text: "show me" },
    { type: "message", agent: "a1", id: "m1", text: ["Here:", "", "```ts", ...TS, "```"].join("\n") },
  ]);
  const s = shot(state);
  expect(s.text).toMatchSnapshot();
  expect(s.roles).toMatchSnapshot();
  const narrow = codeBlock(['const s = "a long string that wraps past the edge";'], "ts", 24, glyphs);
  expect(
    narrow
      .slice(1)
      .every((l) =>
        l.slice(1).every((sp) => sp.text.trim() === "" || sp.style?.fg !== "text" || !sp.text.includes("long")),
      ),
  ).toBe(true);
  expect(narrow.length).toBeGreaterThan(2);
});

test("streaming an unclosed fence never throws, and lines already written keep their colours", () => {
  const text = ["Look:", "", "```js", "const a = 1;", "let b = 'two';", "// done", "call(a, b);", "```"].join("\n");
  const final = markdown(text, 60, glyphs);
  for (let n = 1; n <= text.length; n++) {
    const lines = markdown(text.slice(0, n), 60, glyphs);
    const done = text.slice(0, n).split("\n").length - 1;
    for (let i = 0; i < Math.min(done, lines.length - 1); i++) expect(lines[i]).toEqual(final[i]!);
  }
});

test("a very large block is highlighted only up to the cap and stays fast", () => {
  const lines = Array.from({ length: HIGHLIGHT_MAX_LINES + 500 }, (_, i) => `const v${i} = "${i}"; // line`);
  const start = performance.now();
  const out = codeBlock(lines, "ts", 80, glyphs);
  expect(performance.now() - start).toBeLessThan(500);
  expect(roleOf(out.slice(1, 3), "const")).toBe("codeKeyword");
  expect(out.at(-1)!.slice(1)).toEqual([{ text: lines.at(-1)!, style: { fg: "text" } }]);
});

function expanded(name: string, title: string, input: unknown, width = 80) {
  const state = testState(width, 24, { layout: { sidebarShown: false } });
  opened(state, session("s1", `${HOME}/x`, "x", 1));
  feed(state, "s1", [
    { type: "prompt", agent: "a1", text: "go" },
    { type: "tool_call", agent: "a1", call: "c1", name, title, input },
    { type: "tool_result", agent: "a1", call: "c1", ok: true, text: "The file has been updated." },
  ] as EventBody[]);
  handle(state, { type: "key", key: key("o", { ctrl: true }) });
  return state;
}

const EDIT = {
  file_path: "/x/a.ts",
  old_string: "function f() {\n  return 1;\n}",
  new_string: "function f() {\n  // two now\n  return 2;\n}",
};

test("an expanded Edit is a diff: removed lines quiet, added lines highlighted, a sign column", () => {
  const s = shot(expanded("Edit", "Edit a.ts", EDIT));
  expect(s.text).toMatchSnapshot();
  expect(s.roles).toMatchSnapshot();
  expect(s.text).toContain("  - │   return 1;");
  expect(s.text).toContain("  + │   // two now");
  expect(s.grid.roleOf("-")).toBe("diffRemoved");
  expect(s.grid.roleOf("  return 1;")).toBe("diffRemoved");
  expect(s.grid.roleOf("// two now")).toBe("codeComment");
  expect(s.grid.roleOf("2;")).toBe("codeNumber");
  expect(s.grid.roleOf("function f()")).toBe("textDim");
  expect(summary("Edit", EDIT, "ok", glyphs)).toBe(`${glyphs.plus}2 ${glyphs.minus}1`);
});

test("hunks with line numbers show them, and several hunks are kept apart", () => {
  const hunks: Hunk[] = [
    {
      oldStart: 9,
      newStart: 9,
      lines: [
        { kind: " ", text: "a" },
        { kind: "-", text: "b" },
        { kind: "+", text: "B" },
      ],
    },
    { oldStart: 120, newStart: 120, lines: [{ kind: "+", text: "z" }] },
  ];
  const rows = diffRows(hunks, "", 40, glyphs).map((l) =>
    l
      .map((s) => s.text)
      .join("")
      .trimEnd(),
  );
  expect(rows).toEqual(["  9   │ a", " 10 - │ b", " 10 + │ B", `${glyphs.ellipsis}`, "120 + │ z"]);
});

test("a hunk built from two strings keeps shared lines as context, and MultiEdit shows each edit", () => {
  expect(hunkFrom("a\nb\nc", "a\nB\nc").lines).toEqual([
    { kind: " ", text: "a" },
    { kind: "-", text: "b" },
    { kind: "+", text: "B" },
    { kind: " ", text: "c" },
  ]);
  expect(hunkFrom("", "x").lines).toEqual([{ kind: "+", text: "x" }]);
  const s = shot(
    expanded("MultiEdit", "MultiEdit a.ts", {
      file_path: "/x/a.ts",
      edits: [
        { old_string: "one", new_string: "uno" },
        { old_string: "two", new_string: "dos" },
      ],
    }),
  );
  expect(s.text).toContain(`   - │ one\n   + │ uno\n   ${glyphs.ellipsis}\n   - │ two\n   + │ dos`);
});
