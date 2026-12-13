import { afterEach, expect, test } from "bun:test";
import { Transcript } from "../src/client/transcript.ts";
import { fileChange } from "../src/core/claude.ts";
import { type FakeCore, isEvent, startFake, tempDir } from "./support/harness.ts";

const CWD = "/tmp/wisp-e-ICGL";

// Captured from Claude Code 2.1.345 on a real Haiku turn.
const EDIT = {
  filePath: `${CWD}/b.txt`,
  oldString: "three",
  newString: "THREE\n3",
  originalFile: "one\ntwo\nthree\nfour\nfive\n",
  structuredPatch: [
    {
      oldStart: 1,
      oldLines: 5,
      newStart: 1,
      newLines: 6,
      lines: [" one", " two", "-three", "+THREE", "+3", " four", " five"],
    },
  ],
  userModified: false,
  replaceAll: false,
};
const CREATE = {
  type: "create",
  filePath: `${CWD}/a.txt`,
  content: "alpha\nbeta\ngamma",
  structuredPatch: [],
  originalFile: null,
  userModified: false,
};

test("an Edit result gives the file, its counts and the hunks as Claude Code made them", () => {
  expect(fileChange("Edit", EDIT, CWD)).toEqual({ path: "b.txt", added: 2, removed: 1, hunks: EDIT.structuredPatch });
});

test("a Write that creates a file has no patch from Claude Code, so every line is an added hunk", () => {
  expect(fileChange("Write", CREATE, CWD)).toEqual({
    path: "a.txt",
    added: 3,
    removed: 0,
    hunks: [{ oldStart: 0, oldLines: 0, newStart: 1, newLines: 3, lines: ["+alpha", "+beta", "+gamma"] }],
  });
  expect(fileChange("Write", { ...CREATE, content: "x\n" }, CWD)?.added).toBe(1);
  expect(fileChange("Write", { ...CREATE, content: "" }, CWD)).toEqual({
    path: "a.txt",
    added: 0,
    removed: 0,
    hunks: [],
  });
  const update = {
    ...CREATE,
    type: "update",
    structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ["-a", "+b"] }],
  };
  expect(fileChange("Write", update, CWD)).toMatchObject({ added: 1, removed: 1 });
});

test("a notebook edit counts changed lines without hunks. A path outside the folder stays whole", () => {
  const notebook = {
    notebook_path: "/elsewhere/n.ipynb",
    old_source: "a\nb\nc",
    new_source: "a\nx\ny\nc",
    cell_type: "code",
    language: "python",
    edit_mode: "replace",
    original_file: "",
  };
  expect(fileChange("NotebookEdit", notebook, CWD)).toEqual({ path: "/elsewhere/n.ipynb", added: 2, removed: 1 });
});

test("held for review, from Bash, or shaped unexpectedly: no change", () => {
  expect(fileChange("Edit", { ...EDIT, staged: true }, CWD)).toBeUndefined();
  expect(fileChange("Bash", { stdout: "" }, CWD)).toBeUndefined();
  expect(fileChange("Edit", { filePath: 3 }, CWD)).toBeUndefined();
  expect(fileChange("Edit", null, CWD)).toBeUndefined();
  expect(fileChange("Edit", { ...EDIT, structuredPatch: [{ lines: "nope" }] }, CWD)).toBeUndefined();
});

let dir: ReturnType<typeof tempDir>;
let fake: FakeCore | undefined;
afterEach(async () => {
  await fake?.core.stop();
  fake = undefined;
  dir?.[Symbol.dispose]();
});

test("changes ride on tool_result, and the session and the transcript keep per-file totals", async () => {
  dir = tempDir();
  fake = await startFake(dir.path);
  const c = await fake.client();
  const { session } = await c.request({ type: "create_session", cwd: dir.path });
  await c.request({ type: "attach", session: session.id, from: 0 });
  for (const text of ["edit", "edit"]) {
    const { seq } = await c.request({ type: "prompt", session: session.id, text });
    await c.waitFor(isEvent("agent_state", (e) => e.seq > seq && e.state === "ready"));
  }
  expect(c.events().find((e) => e.type === "tool_result")).toMatchObject({
    change: { path: "b.txt", added: 2, removed: 1 },
  });
  const [info] = (await c.request({ type: "list_sessions" })).sessions;
  expect(info!.changed).toEqual({ files: 2, added: 7, removed: 2 });
  const view = new Transcript();
  for (const event of c.events()) view.apply({ type: "event", session: session.id, event });
  expect(view.files).toEqual({ "b.txt": { added: 4, removed: 2 }, "a.txt": { added: 3, removed: 0 } });
  const tool = view.turns[0]!.items.find((i) => i.kind === "tool");
  expect(tool?.kind === "tool" && tool.result?.change?.hunks?.[0]?.lines).toEqual(EDIT.structuredPatch[0]!.lines);
});
