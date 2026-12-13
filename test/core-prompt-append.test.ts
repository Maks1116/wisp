import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { claudeDriver } from "../src/core/claude.ts";
import { readConfig } from "../src/core/config.ts";
import type { DriverOutput } from "../src/core/driver.ts";
import { promptAppend, SUBAGENT_SUMMARIES } from "../src/core/prompt-append.ts";
import { tempDir } from "./support/harness.ts";

test("the summary instruction is on unless [agent] subagentSummaries = false, and a broken file leaves it on", () => {
  using dir = tempDir();
  const path = join(dir.path, "config.toml");
  expect(promptAppend(undefined)).toBe(SUBAGENT_SUMMARIES);
  expect(promptAppend(path)).toBe(SUBAGENT_SUMMARIES);
  writeFileSync(path, '[agent]\nmodel = "opus"\n');
  expect(promptAppend(path)).toBe(SUBAGENT_SUMMARIES);
  writeFileSync(path, "[agent]\nsubagentSummaries = false\n");
  expect(promptAppend(path)).toBeUndefined();
  const read = readConfig(path, false);
  expect(read.ok && read.config.problems).toEqual([]);
  writeFileSync(path, '[agent]\nsubagentSummaries = "no"\n');
  const wrong = readConfig(path, false);
  expect(wrong.ok && wrong.config.problems).toEqual(["agent.subagentSummaries should be true or false"]);
  writeFileSync(path, "[agent\n");
  expect(promptAppend(path)).toBe(SUBAGENT_SUMMARIES);
});

/** Starts a driver whose query only records the options it was given. */
async function optionsGiven(append?: () => string | undefined) {
  using dir = tempDir();
  const out: DriverOutput[] = [];
  let options: Record<string, any> | undefined;
  const query = ((input: { options: Record<string, any> }) => {
    options = input.options;
    return Object.assign((async function* () {})(), {
      interrupt: async () => {},
      close: () => {},
      supportedModels: async () => [],
      setModel: async () => {},
      setPermissionMode: async () => {},
    });
  }) as never;
  const ctx = {
    session: "s",
    agent: "a1",
    cwd: dir.path,
    blobs: dir.path,
    chosen: {},
    remember() {},
    emit: (o: DriverOutput) => void out.push(o),
  };
  const driver = claudeDriver(ctx, { keepApiKey: false, query, ...(append ? { append } : {}) });
  driver.prompt("go");
  const end = Date.now() + 3000;
  while (!options && Date.now() < end) await Bun.sleep(5);
  await driver.stop?.();
  return options!;
}

test("the driver adds the text through Claude Code's append flag and never names a system prompt", async () => {
  const withText = await optionsGiven(() => "extra words");
  expect(withText.extraArgs).toEqual({ "append-system-prompt": "extra words" });
  expect(withText.systemPrompt).toBeUndefined();
  const without = await optionsGiven(() => undefined);
  expect(without.extraArgs).toBeUndefined();
  expect(without.systemPrompt).toBeUndefined();
  expect((await optionsGiven()).extraArgs).toBeUndefined();
});
