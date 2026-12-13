import { expect, test } from "bun:test";
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openLog } from "../src/core/log.ts";
import type { Event } from "../src/protocol.ts";
import { tempDir } from "./support/harness.ts";

const event = (seq: number): Event => ({
  seq,
  at: 1000 + seq,
  by: { kind: "core" },
  type: "prompt",
  agent: "a1",
  text: `p${seq} ✓`,
});

test("events written are read back in order", () => {
  using dir = tempDir();
  const path = join(dir.path, "s.jsonl");
  const log = openLog(path);
  for (let i = 0; i < 3; i++) log.append(event(i));
  log.close();
  const again = openLog(path);
  expect(again.events).toEqual([event(0), event(1), event(2)]);
  again.close();
});

test("a torn last line is cut off and the file truncated to the last good line", () => {
  using dir = tempDir();
  const path = join(dir.path, "s.jsonl");
  const log = openLog(path);
  log.append(event(0));
  log.append(event(1));
  log.close();
  const good = readFileSync(path, "utf8");
  appendFileSync(path, JSON.stringify(event(2)).slice(0, 20));
  const again = openLog(path);
  expect(again.events).toEqual([event(0), event(1)]);
  expect(readFileSync(path, "utf8")).toBe(good);
  again.append(event(2));
  again.close();
  expect(openLog(path).events).toHaveLength(3);
});

test("a complete but invalid last line is cut off too. One in the middle is an error", () => {
  using dir = tempDir();
  const path = join(dir.path, "s.jsonl");
  appendFileSync(path, `${JSON.stringify(event(0))}\n{oops\n`);
  expect(openLog(path).events).toEqual([event(0)]);
  appendFileSync(path, `{oops\n${JSON.stringify(event(1))}\n`);
  expect(() => openLog(path)).toThrow(/not valid JSON/);
});
