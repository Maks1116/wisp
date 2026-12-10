import { describe, expect, test } from "bun:test";
import { join, resolve } from "node:path";
import { findRoot, run } from "../tools/kb.ts";
import { symbolsOf } from "../tools/kb/symbols.ts";

const fixtures = resolve(import.meta.dir, "fixtures/kb");
const ok = join(fixtures, "ok");
const bad = join(fixtures, "bad");
const kb = (root: string, ...args: string[]) => run(args, { root, cwd: root, color: false });

describe("symbols", () => {
  test("kinds and line ranges", async () => {
    const found = Object.fromEntries(
      (await symbolsOf(join(ok, "src/shapes.ts"))).map((s) => [s.name, [s.start, s.end]]),
    );
    expect(found).toEqual({
      plain: [1, 3],
      tricky: [5, 10],
      named: [12, 14],
      Box: [16, 25],
      "Box.size": [17, 17],
      "Box.#secret": [18, 18],
      "Box.open": [19, 21],
      "Box.half": [22, 24],
      arrow: [27, 29],
      counter: [31, 31],
      table: [33, 38],
      "table.alpha": [34, 34],
      "table.beta": [35, 37],
      Point: [40, 43],
      "Point.x": [41, 41],
      "Point.y": [42, 42],
      Shape: [45, 48],
      "Shape.area": [46, 46],
      "Shape.scale": [47, 47],
      Color: [50, 53],
      "Color.Red": [51, 51],
      "Color.Green": [52, 52],
      a: [55, 55],
      b: [55, 55],
      wide: [57, 57],
      afterWide: [58, 58],
    });
  });

  test("non-TypeScript files have no symbols", async () => {
    expect(await symbolsOf(join(ok, "src/notes.txt"))).toEqual([]);
  });
});

describe("why", () => {
  test("innermost symbol first, then outer symbols, then the file", async () => {
    const r = await kb(ok, "why", "src/shapes.ts:20");
    const order = ["open-reads-size", "plain-increments", "box-is-small", "shapes-file"].map((id) =>
      r.out.indexOf(id),
    );
    expect(r.code).toBe(0);
    expect(order.every((i) => i >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order[0]).toBeLessThan(order[1]!);
    expect(r.out).toContain("anchor: src/shapes.ts#Box.open");
    expect(r.out).toContain("Inner entry for the method only.");
  });

  test("an entry anchored twice to the line prints once", async () => {
    const r = await kb(ok, "why", "src/shapes.ts:20");
    expect(r.out.split("plain-increments").length).toBe(2);
  });

  test("a line outside any symbol gets only the file's entries", async () => {
    const r = await kb(ok, "why", "src/shapes.ts:4");
    expect(r.out).toContain("shapes-file");
    expect(r.out).not.toContain("box-is-small");
  });

  test("no entry names the symbol it found and exits 0", async () => {
    const none = await kb(ok, "why", "src/lonely.ts:2");
    expect(none.code).toBe(0);
    expect(none.out).toContain("symbol lonely");
    expect(none.out.split("\n").length).toBe(1);
    expect((await kb(ok, "why", "src/lonely.ts:4")).out).toContain("no enclosing symbol");
  });

  test("braces in strings, templates and comments do not break ranges", async () => {
    const r = await kb(ok, "why", "src/shapes.ts:12");
    expect(r.out).not.toContain("box-is-small");
    const inside = await kb(ok, "why", "src/shapes.ts:16");
    expect(inside.out).toContain("box-is-small");
  });

  test("a file alone lists the entries anchored anywhere in it", async () => {
    const r = await kb(ok, "why", "src/shapes.ts");
    for (const id of ["plain-increments", "box-is-small", "open-reads-size", "shapes-file"]) {
      expect(r.out).toContain(id);
    }
    expect(r.out).not.toContain("notes-file");
  });

  test("a non-TypeScript file is anchored whole", async () => {
    const r = await kb(ok, "why", "src/notes.txt:2");
    expect(r.out).toContain("notes-file");
  });

  test("a path relative to the current directory works", async () => {
    const r = await run(["why", "shapes.ts:20"], { root: ok, cwd: join(ok, "src"), color: false });
    expect(r.out).toContain("open-reads-size");
  });

  test("a missing file or line is an error", async () => {
    const file = await kb(ok, "why", "src/nope.ts:1");
    expect(file.code).toBe(1);
    expect(file.err).toContain("no such file");
    const line = await kb(ok, "why", "src/shapes.ts:999");
    expect(line.code).toBe(1);
    expect(line.err).toContain("no line 999");
    expect((await kb(ok, "why", "src/shapes.ts:0")).code).toBe(1);
  });

  test("colour only when asked", async () => {
    const r = await run(["why", "src/shapes.ts:20"], { root: ok, cwd: ok, color: true });
    expect(r.out).toContain("\x1b[1m");
    expect((await kb(ok, "why", "src/shapes.ts:20")).out).not.toContain("\x1b");
  });
});

describe("find", () => {
  test("every word must match, case-insensitively, in id, title or body", async () => {
    const both = await kb(ok, "find", "NEEDLE", "word");
    expect(both.out).toContain("shapes-file");
    expect(both.out).not.toContain("notes-file");
    expect((await kb(ok, "find", "needle", "thread")).out).toContain("notes-file");
    expect((await kb(ok, "find", "needle", "absent")).out).toContain("no entry matches");
    expect((await kb(ok, "find", "open-reads")).out).toContain("Open reads size");
  });

  test("prints the anchors", async () => {
    expect((await kb(ok, "find", "plain")).out).toContain("src/shapes.ts#plain, src/shapes.ts#Box.open");
  });
});

describe("list", () => {
  test("sorted by id, ideas.md skipped", async () => {
    const lines = (await kb(ok, "list")).out.split("\n");
    expect(lines.map((l) => l.split(/\s+/)[0])).toEqual([
      "box-is-small",
      "notes-file",
      "open-reads-size",
      "plain-increments",
      "shapes-file",
    ]);
    expect(lines[0]).toContain("2026-01-03");
  });
});

describe("check", () => {
  test("a good root passes", async () => {
    const r = await kb(ok, "check");
    expect(r.code).toBe(0);
    expect(r.out).toContain("5 entries");
  });

  test("every kind of problem is reported", async () => {
    const r = await kb(bad, "check");
    expect(r.code).toBe(1);
    const lines = r.err.split("\n");
    const has = (id: string, text: string) =>
      expect(lines).toContain(`kb/${id}.md: ${text}`);
    has("bad-date", "date must be YYYY-MM-DD");
    has("empty-anchors", "anchors must be a non-empty list of strings");
    has("missing-file", "anchor src/gone.ts#x: file does not exist");
    has("missing-symbol", "anchor src/code.ts#nothing: no symbol nothing in src/code.ts");
    has("text-symbol", "anchor src/notes.txt#x: symbols can only be anchored in TypeScript files");
    has("no-title", 'expected exactly one "# " title, found 0');
    has("two-titles", 'expected exactly one "# " title, found 2');
    has("too-long", "body is 16 lines, at most 15");
    has("no-frontmatter", "no frontmatter");
    expect(r.err).toContain("kb/bad-yaml.md: frontmatter does not parse");
    expect(r.err).not.toContain("kb/good.md");
    expect(r.err).not.toContain("kb/ideas.md");
  });
});

describe("root", () => {
  test("found by walking up", () => {
    expect(findRoot(join(ok, "src"))).toBe(ok);
  });

  test("the real repository's entries all resolve", async () => {
    const root = findRoot(import.meta.dir)!;
    const r = await kb(root, "check");
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
  });
});
