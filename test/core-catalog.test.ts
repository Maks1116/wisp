import { afterEach, expect, test } from "bun:test";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { claudeConfigDir, readCatalog } from "../src/core/catalog.ts";
import { modelOption } from "../src/core/claude.ts";
import { tempDir } from "./support/harness.ts";

let dir: ReturnType<typeof tempDir>;
afterEach(() => dir[Symbol.dispose]());

const CVP = { message: "CVP: Defense Access", variant: "neutral" };

function catalog(models: unknown[], version = 2) {
  return JSON.stringify({
    version,
    fetchedAt: 1,
    staleAt: 2,
    catalog: { surface: "cc", config: { id: "cc", models } },
  });
}

function folder(files: Record<string, string>): string {
  const cache = join(dir.path, "cache", "model-catalog");
  mkdirSync(cache, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(cache, name), text);
  return dir.path;
}

const FULL = catalog([
  {
    id: "claude-opus-5-5",
    name: "Opus 5.5",
    section: "main",
    badge: CVP,
    program_badge: CVP,
    selector_badge: { message: "CVP", variant: "neutral" },
  },
  { id: "claude-fable-5-2", name: "Fable 5.2", section: "main" },
  {
    id: "claude-sonnet-4-6",
    section: "overflow",
    badge: { message: "Available until December 17" },
    selector_badge: { message: "Leaves Dec 17" },
  },
  {
    id: "claude-mythos-5-2",
    section: "overflow",
    early_access: true,
    badge: CVP,
    program_badge: CVP,
    selector_badge: { message: "CVP" },
  },
]);
const MASKED = JSON.stringify({ version: 1, ids: ["claude-mythos-5-2"] });

test("the catalog gives the program badge, a note that is not just a short badge, and the program models", () => {
  dir = tempDir();
  const marks = readCatalog(folder({ "org-abc-cc.json": FULL, "masked-ids.json": MASKED }));
  expect(Object.fromEntries(marks)).toEqual({
    "claude-opus-5-5": { badge: "CVP: Defense Access" },
    "claude-sonnet-4-6": { note: "Leaves Dec 17" },
    "claude-mythos-5-2": { badge: "CVP: Defense Access", program: true },
  });
});

test("an alias row gets the marks of the model it resolves to", () => {
  dir = tempDir();
  const marks = readCatalog(folder({ "org-abc-cc.json": FULL }));
  const opus = { value: "opus", resolvedModel: "claude-opus-5-5", displayName: "Opus 5.5", description: "d" };
  expect(modelOption(opus, marks)).toEqual({
    id: "opus",
    name: "Opus 5.5",
    description: "d",
    efforts: [],
    resolved: "claude-opus-5-5",
    badge: "CVP: Defense Access",
  });
  expect(modelOption({ value: "claude-fable-5-2", displayName: "Fable 5.2", description: "d" }, marks)).toEqual({
    id: "claude-fable-5-2",
    name: "Fable 5.2",
    description: "d",
    efforts: [],
  });
});

test("with several catalogs the newest file wins, and the badges file serves when there is no full one", () => {
  dir = tempDir();
  const old = catalog([{ id: "claude-opus-5-5", program_badge: { message: "Old" } }]);
  const root = folder({ "a-1-cc.json": old, "b-2-cc.json": FULL });
  const cache = join(root, "cache", "model-catalog");
  utimesSync(join(cache, "a-1-cc.json"), new Date(2000, 1), new Date(2000, 1));
  expect(readCatalog(root).get("claude-opus-5-5")).toEqual({ badge: "CVP: Defense Access" });
  dir[Symbol.dispose]();
  dir = tempDir();
  const badges = folder({
    "a-1-cc.badges.json": catalog([{ id: "claude-opus-5-5", section: "main", program_badge: CVP }]),
  });
  expect(readCatalog(badges).get("claude-opus-5-5")).toEqual({ badge: "CVP: Defense Access" });
});

test("anything unexpected gives no marks and no error", () => {
  dir = tempDir();
  expect(readCatalog(join(dir.path, "missing")).size).toBe(0);
  expect(readCatalog(folder({ "x-cc.json": "{not json" })).size).toBe(0);
  for (const text of [
    catalog([], 3),
    JSON.stringify({ version: 2 }),
    catalog([{ id: 5 }, { program_badge: CVP }, null]),
    "[]",
  ]) {
    dir[Symbol.dispose]();
    dir = tempDir();
    expect(readCatalog(folder({ "x-cc.json": text, "masked-ids.json": "{bad" })).size).toBe(0);
  }
  dir[Symbol.dispose]();
  dir = tempDir();
  const marks = readCatalog(
    folder({ "masked-ids.json": JSON.stringify({ version: 9, ids: ["claude-mythos-5-2"] }), "x-cc.json": FULL }),
  );
  expect(marks.get("claude-mythos-5-2")).toEqual({ badge: "CVP: Defense Access" });
});

test("the catalog lives under CLAUDE_CONFIG_DIR when it is set, else ~/.claude", () => {
  dir = tempDir();
  expect(claudeConfigDir({ CLAUDE_CONFIG_DIR: "/x/y", HOME: "/home/a" })).toBe("/x/y");
  expect(claudeConfigDir({ HOME: "/home/a" })).toBe("/home/a/.claude");
});
