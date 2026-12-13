import { expect, test } from "bun:test";
import { Grid } from "../src/tui/grid.ts";
import { paint } from "../src/tui/paint.ts";
import { tempDir } from "./support/harness.ts";

const colors = { text: "#f5e6d8", accent: "#f0883e", warn: "#f2c45a", bg: "none", surface: "#2a1a12" };
const body = (s: string) => s.replace(/^\x1b\[\?2026h\x1b\[\?25l/, "").replace(/\x1b\[\?2026l$/, "");

test("a first frame clears and writes only what is not blank, inside synchronized output", () => {
  const g = new Grid(10, 2);
  g.put(2, 1, "hi", { fg: "accent" });
  const out = paint(null, g, colors);
  expect(out.startsWith("\x1b[?2026h\x1b[?25l\x1b[0m\x1b[H\x1b[2J")).toBe(true);
  expect(out.endsWith("\x1b[?2026l")).toBe(true);
  expect(body(out)).toBe("\x1b[0m\x1b[H\x1b[2J\x1b[2;3H\x1b[0;38;2;240;136;62mhi\x1b[0m");
});

test("an unchanged frame writes nothing but the frame markers", () => {
  const a = new Grid(5, 1);
  a.put(0, 0, "abc");
  const b = new Grid(5, 1);
  b.put(0, 0, "abc");
  expect(body(paint(a, b, colors))).toBe("");
});

test("the diff moves only to changed cells and keeps the pen across a run", () => {
  const a = new Grid(10, 2);
  a.put(0, 0, "hello");
  a.put(0, 1, "world");
  const b = new Grid(10, 2);
  b.put(0, 0, "help!");
  b.put(0, 1, "world");
  expect(body(paint(a, b, colors))).toBe("\x1b[1;4H\x1b[0;38;2;245;230;216mp!\x1b[0m");
});

test("a cell with background none resets to the default background, never a colour", () => {
  const a = new Grid(4, 1);
  a.put(0, 0, "x", { fg: "text", bg: "surface" });
  const b = new Grid(4, 1);
  b.put(0, 0, "x", { fg: "text", bg: "none" });
  const out = body(paint(a, b, colors));
  expect(out).toBe("\x1b[1;1H\x1b[0;38;2;245;230;216mx\x1b[0m");
  expect(out).not.toContain("48;");
  const c = new Grid(4, 1);
  c.put(0, 0, "x", { fg: "text", bg: "bg" });
  expect(body(paint(a, c, colors))).not.toContain("48;");
});

test("a pill's background is painted from its role", () => {
  const g = new Grid(6, 1);
  g.put(0, 0, " v ", { fg: "bg", bg: "warn", bold: true });
  expect(paint(null, g, colors)).toContain("\x1b[0;1;48;2;242;196;90m v ");
});

test("wide characters take two cells and the cursor is placed again after them", () => {
  const a = new Grid(6, 1);
  const b = new Grid(6, 1);
  b.put(0, 0, "中x");
  expect(b.chars.slice(0, 3)).toEqual(["中", "", "x"]);
  expect(body(paint(a, b, colors))).toBe("\x1b[1;1H\x1b[0;38;2;245;230;216m中\x1b[1;3Hx\x1b[0m");
});

test("overwriting half of a wide character blanks the other half", () => {
  const g = new Grid(4, 1);
  g.put(0, 0, "中");
  g.put(1, 0, "a");
  expect(g.chars.slice(0, 2)).toEqual([" ", "a"]);
  g.put(0, 0, "中");
  g.put(0, 0, "b");
  expect(g.chars.slice(0, 2)).toEqual(["b", " "]);
});

test("a wide character that does not fit at the edge leaves a space", () => {
  const g = new Grid(3, 1);
  g.put(0, 0, "ab中");
  expect(g.rows()[0]).toBe("ab ");
});

test("combining marks and emoji stay one cell or two with their grapheme", () => {
  const g = new Grid(6, 1);
  g.put(0, 0, "é👍🏽z");
  expect(g.chars.slice(0, 4)).toEqual(["é", "👍🏽", "", "z"]);
  expect(g.text()).toBe("é👍🏽z");
});

test("a resize repaints the whole screen", () => {
  const a = new Grid(4, 1);
  a.put(0, 0, "ab");
  const b = new Grid(5, 2);
  b.put(0, 0, "ab");
  expect(paint(a, b, colors)).toContain("\x1b[2J");
});

test("the cursor is shown where the frame puts it", () => {
  const g = new Grid(4, 2);
  g.cursor = { x: 2, y: 1 };
  expect(paint(null, g, colors)).toEndWith("\x1b[2;3H\x1b[?25h\x1b[?2026l");
});

test("kitty: an image goes by path in one command with its virtual placement, or in base64 chunks", async () => {
  const { transmit, place, fit, pngSize, MAX_CELLS } = await import("../src/tui/kitty.ts");
  expect(MAX_CELLS).toBe(297);
  const box = { id: 42, path: "/tmp/a.png", cols: 10, rows: 4 };
  expect(transmit(box, true)).toBe(`\x1b_Ga=T,U=1,q=2,f=100,i=42,p=1,c=10,r=4,t=f;${btoa("/tmp/a.png")}\x1b\\`);
  expect(place({ ...box, cols: 5, rows: 2 })).toBe("\x1b_Ga=p,U=1,q=2,i=42,p=1,c=5,r=2\x1b\\");
  const { writeFileSync } = await import("node:fs");
  using tmp = tempDir();
  const dir = tmp.path;
  const png = Buffer.alloc(9000, 1);
  png.writeUInt32BE(0x89504e47, 0);
  png.write("IHDR", 12, "ascii");
  png.writeUInt32BE(640, 16);
  png.writeUInt32BE(480, 20);
  writeFileSync(`${dir}/x.png`, png);
  expect(pngSize(`${dir}/x.png`)).toEqual({ width: 640, height: 480 });
  const chunks = transmit({ ...box, path: `${dir}/x.png` }, false)
    .split("\x1b\\")
    .filter(Boolean);
  expect(chunks).toHaveLength(3);
  expect(chunks[0]).toStartWith("\x1b_Ga=T,U=1,q=2,f=100,i=42,p=1,c=10,r=4,m=1;");
  expect(chunks[2]).toStartWith("\x1b_Gq=2,m=0;");
  const g = { supported: true, cell: { width: 8, height: 16 }, files: new WeakMap<object, { stamp: string }>() };
  expect(fit({ path: "/p.png", mime: "image/png", width: 640, height: 480 }, g, 60, 16)).toMatchObject({
    cols: 43,
    rows: 16,
  });
  expect(fit({ path: "/p.png", mime: "image/png", width: 80, height: 32 }, g, 60, 16)).toMatchObject({
    cols: 10,
    rows: 2,
  });
  expect(fit({ path: "/p.jpg", mime: "image/jpeg", width: 80, height: 32 }, g, 60, 16)).toBeUndefined();
});
