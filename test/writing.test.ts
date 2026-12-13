import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { check } from "../tools/writing.ts";

test("no em dashes or dot separators, and no semicolon joining sentences in interface strings", () => {
  expect(check()).toEqual([]);
});

test("the check finds each kind of break, and allows the rule's own examples", () => {
  const dir = mkdtempSync(join(tmpdir(), "wisp-writing-"));
  mkdirSync(join(dir, "kb"));
  mkdirSync(join(dir, "src/tui"), { recursive: true });
  writeFileSync(join(dir, "kb/a.md"), "fine\nfast — simple\nwisp · core\n");
  writeFileSync(join(dir, "CLAUDE.md"), "- No Unicode dots (`·`, `•`) as separators.\n• item\n");
  writeFileSync(
    join(dir, "src/main.ts"),
    'fail("no core; start one");\nconst x = 1; const y = 2;\nfail("no core. Start one.");\n',
  );
  expect(check(dir)).toEqual([
    'kb/a.md:2: "—"',
    'kb/a.md:3: "·"',
    'CLAUDE.md:2: "•"',
    'src/main.ts:1: semicolon joining sentences in "no core; start one"',
  ]);
});
