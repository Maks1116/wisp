import { expect, test } from "bun:test";
import type { EventBody } from "../src/protocol.ts";
import { Grid } from "../src/tui/grid.ts";
import { handle } from "../src/tui/input.ts";
import { key } from "../src/tui/keys.ts";
import { unnumbered } from "../src/tui/views/expanded.ts";
import { meter } from "../src/tui/views/parts.ts";
import { feed, HOME, opened, session, shot, testState } from "./support/tui.ts";

function expanded(name: string, title: string, input: unknown, ok: boolean, text: string, height = 24) {
  const state = testState(90, height, { layout: { sidebarShown: false } });
  opened(state, session("s1", `${HOME}/x`, "x", 1));
  feed(state, "s1", [
    { type: "prompt", agent: "a1", text: "go" },
    { type: "tool_call", agent: "a1", call: "c1", name, title, input },
    { type: "tool_result", agent: "a1", call: "c1", ok, text },
  ] as EventBody[]);
  handle(state, { type: "key", key: key("o", { ctrl: true }) });
  return state;
}

const body = (state: ReturnType<typeof testState>) => {
  const rows = shot(state)
    .grid.rows()
    .map((r) => r.slice(1).trimEnd());
  const start = rows.findIndex((r) => r.startsWith("▼"));
  const end = rows.findIndex((r, i) => i > start && (r.startsWith("⠋") || r.startsWith("─")));
  return rows.slice(start, end).join("\n").trimEnd();
};

test("expanded Write: the path, then the content as a code block, unescaped, no boilerplate", () => {
  const s = expanded(
    "Write",
    "Write hi.sh",
    { file_path: "/home/ada/hi.sh", content: '#!/bin/sh\necho "hi\\\\there"\n' },
    true,
    "File created successfully at: /home/ada/hi.sh",
  );
  expect(body(s)).toBe(
    ["▼ Write hi.sh", "  /home/ada/hi.sh", "  │ sh", "  │ #!/bin/sh", '  │ echo "hi\\\\there"'].join("\n"),
  );
  expect(shot(s).text).not.toContain("successfully");
  expect(shot(s).grid.roleOf("│ sh")).toBe("border");
  expect(shot(s).text).toMatchSnapshot();
});

test("expanded Edit: a diff with shared lines as context", () => {
  const s = expanded(
    "Edit",
    "Edit a.ts",
    { file_path: "/x/a.ts", old_string: "f() {\n  return 1;\n}", new_string: "f() {\n  return 2;\n  // two\n}" },
    true,
    "The file has been updated.",
  );
  expect(body(s)).toBe(
    [
      "▼ Edit a.ts",
      "  /x/a.ts",
      "    │ f() {",
      "  - │   return 1;",
      "  + │   return 2;",
      "  + │   // two",
      "    │ }",
    ].join("\n"),
  );
  const g = shot(s).grid;
  expect(g.roleOf("-")).toBe("diffRemoved");
  expect(g.roleOf("+")).toBe("diffAdded");
  expect(g.roleOf("f() {")).toBe("textDim");
  expect(shot(s).roles).toMatchSnapshot();
});

test("expanded Bash: the command as code, output capped with a way to see the rest", () => {
  const out = Array.from({ length: 45 }, (_, i) => `line ${i + 1}`).join("\n");
  const s = expanded("Bash", "Bash: seq", { command: "for i in $(seq 45); do\n  echo line $i\ndone" }, true, out, 50);
  const text = body(s);
  expect(text).toContain("  │ sh\n  │ for i in $(seq 45); do\n  │   echo line $i\n  │ done\n  line 1\n");
  expect(text).toContain("  line 30\n  … 15 more lines");
  expect(text).not.toContain("line 31");
  expect(shot(s).grid.roleOf("line 1")).toBe("text");
  expect(shot(s).text).toMatchSnapshot();
  handle(s, { type: "key", key: key("o", { ctrl: true }) });
  expect(shot(s).text).toContain("line 45");
  expect(shot(s).text).not.toContain("more lines");
  handle(s, { type: "key", key: key("o", { ctrl: true }) });
  expect(shot(s).text).toContain("▶ Bash: seq   45 lines");
  const failed = expanded("Bash", "Bash: false", { command: "false" }, false, "exit 1");
  expect(shot(failed).grid.roleOf("exit 1")).toBe("error");
});

test("expanded unknown tool: fields as name and value, no JSON quoting. Then the result", () => {
  const s = expanded(
    "WebFetch",
    "Fetch example.com",
    { url: "https://example.com", prompt: "Summarise\nbriefly", options: { depth: 2, tags: ["a", "b"] } },
    true,
    "Example Domain.",
  );
  expect(body(s)).toBe(
    [
      "▼ Fetch example.com",
      "  url  https://example.com",
      "  prompt",
      "    Summarise",
      "    briefly",
      "  options",
      "    depth  2",
      "    tags",
      "      1  a",
      "      2  b",
      "  Example Domain.",
    ].join("\n"),
  );
  expect(shot(s).text).not.toContain('"');
  expect(shot(s).text).toMatchSnapshot();
});

test("expanded Read strips line numbers only when every line has one", () => {
  expect(unnumbered("     1\tconst a = 1;\n     2\t\n     3\tb")).toBe("const a = 1;\n\nb");
  expect(unnumbered("1→x\n2→y\n")).toBe("x\ny");
  expect(unnumbered("12 apples\nno number")).toBe("12 apples\nno number");
  const s = expanded(
    "Read",
    "Read a.ts",
    { file_path: "/x/a.ts", offset: 10, limit: 2 },
    true,
    "    10\tconst a = 1;\n    11\tconst b = 2;",
  );
  expect(body(s)).toBe(
    ["▼ Read a.ts", "  /x/a.ts  lines 10–12", "  │ ts", "  │ const a = 1;", "  │ const b = 2;"].join("\n"),
  );
});

test("the title starts in the same column whatever the marker", () => {
  const state = testState(80, 14, { layout: { sidebarShown: false }, theme: { glyphs: { collapsed: "中" } } });
  opened(state, session("s1", `${HOME}/x`, "x", 1));
  feed(state, "s1", [
    { type: "prompt", agent: "a1", text: "go" },
    { type: "tool_call", agent: "a1", call: "c1", name: "X", title: "Done one", input: {} },
    { type: "tool_result", agent: "a1", call: "c1", ok: true, text: "" },
    { type: "tool_call", agent: "a1", call: "c2", name: "X", title: "Running one", input: {} },
  ]);
  const rows = shot(state).grid.rows();
  const done = rows.find((r) => r.includes("Done one"))!;
  const running = rows.find((r) => r.includes("Running one"))!;
  expect(Bun.stringWidth(done.slice(0, done.indexOf("Done")))).toBe(
    Bun.stringWidth(running.slice(0, running.indexOf("Running"))),
  );
});

test("the state segment says nothing when the agent is ready, and shows work", () => {
  const state = testState(90, 10, { layout: { sidebarShown: false } });
  opened(state, session("s1", `${HOME}/x`, "x", 1));
  feed(state, "s1", [{ type: "agent_state", agent: "a1", state: "ready" }]);
  const ready = shot(state).line(9);
  expect(ready).toMatchSnapshot();
  expect(ready).not.toContain("ready");
  feed(state, "s1", [{ type: "prompt", agent: "a1", text: "go" }]);
  const working = shot(state).line(9);
  expect(working).toMatchSnapshot();
  expect(working).toContain("⠋ working");
});

test("meters at 90%, 40% and 10% left: grey for what is used, the status colour for what is left", () => {
  const { glyphs } = testState().settings;
  const grids = [0.9, 0.4, 0.1].map((left) => {
    const g = new Grid(10, 1);
    g.line(0, 0, meter(left, glyphs).spans);
    return g.roles()[0];
  });
  expect(grids).toEqual(["meterSpent@0 success@1", "meterSpent@0 warn@6", "meterSpent@0 error@9"]);
});
