import { expect, test } from "bun:test";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { query as sdkQuery } from "@anthropic-ai/claude-agent-sdk";
import { claudeDriver } from "../src/core/claude.ts";
import { OFF, shownTool, workerDecision, workerTools } from "../src/core/claude-worker.ts";
import type { DriverContext, DriverOutput } from "../src/core/driver.ts";
import { SUBAGENT_SUMMARIES } from "../src/core/prompt-append.ts";
import { tempDir } from "./support/harness.ts";

const S = { uuid: "u", session_id: "cs" };

/** A Claude Code that keeps the options it was started with, plays `messages`, then waits to be closed. */
function recorded(messages: unknown[], seen: { options?: any }) {
  return ((params: { options: unknown }) => {
    seen.options = params.options;
    let closed = false;
    const gen = (async function* () {
      for (const m of messages) {
        if (typeof m === "function") await m();
        else yield m;
      }
      while (!closed) await Bun.sleep(5);
    })();
    return Object.assign(gen, { close: () => void (closed = true), interrupt: async () => {}, getContextUsage: async () => Promise.reject(new Error("not in tests")) });
  }) as unknown as typeof sdkQuery;
}

function context(dir: string, calls: unknown[], out: DriverOutput[], mode?: string): DriverContext {
  return {
    session: "s1",
    agent: "a1",
    cwd: "/srv/work/app",
    blobs: dir,
    chosen: mode ? { mode } : {},
    remember() {},
    emit: (o) => void out.push(o),
    worker: { name: "box", os: "linux", scratch: join(dir, "scratch", "s1"), call: async (tool, input) => (calls.push({ tool, input }), { ok: tool !== "run", text: `${tool} answered` }) },
  };
}

test("a worker session starts Claude Code with no built-in tool, only the wisp tools, in an empty folder, told where the project is", async () => {
  using dir = tempDir();
  const seen: { options?: any } = {};
  const out: DriverOutput[] = [];
  const driver = claudeDriver(context(dir.path, [], out), { keepApiKey: false, append: () => SUBAGENT_SUMMARIES, query: recorded([], seen) });
  driver.prompt("hi");
  const end = Date.now() + 2000;
  while (!seen.options && Date.now() < end) await Bun.sleep(5);
  const o = seen.options;
  expect(o.tools).toEqual([]);
  expect(o.disallowedTools).toEqual(OFF);
  for (const name of ["Agent", "Task", "Bash", "Read", "Write", "Edit", "Glob", "Grep", "WebFetch", "WebSearch"]) expect(o.disallowedTools).toContain(name);
  expect(o.strictMcpConfig).toBe(true);
  expect(Object.keys(o.mcpServers)).toEqual(["wisp"]);
  expect(o.mcpServers.wisp.type).toBe("sdk");
  expect(o.toolAliases).toEqual({ Read: "mcp__wisp__read", Write: "mcp__wisp__write", Edit: "mcp__wisp__edit", Glob: "mcp__wisp__glob", Grep: "mcp__wisp__grep", Bash: "mcp__wisp__run" });
  expect(o.allowedTools).toBeUndefined();
  expect(o.cwd).toBe(join(dir.path, "scratch", "s1"));
  expect(existsSync(o.cwd) && readdirSync(o.cwd)).toEqual([]);
  const append: string = o.extraArgs["append-system-prompt"];
  expect(append).toContain('the worker "box", running linux, in the folder /srv/work/app');
  expect(append).toContain("you cannot reach that machine's files or shell");
  expect(append).toContain("Use the wisp tools for everything");
  expect(append.endsWith(`\n\n${SUBAGENT_SUMMARIES}`)).toBe(true);
  await driver.stop();
});

test("each wisp tool hands its input to the worker as it came, and gives back only its text", async () => {
  using dir = tempDir();
  const calls: unknown[] = [];
  const tools = workerTools(context(dir.path, calls, []).worker!);
  expect(tools.map((t) => t.name)).toEqual(["read", "write", "edit", "glob", "grep", "run"]);
  const edit = tools.find((t) => t.name === "edit")!;
  expect(await edit.handler({ file_path: "a.ts", old_string: "x", new_string: "y" }, {})).toEqual({ content: [{ type: "text", text: "edit answered" }] });
  expect(calls).toEqual([{ tool: "edit", input: { file_path: "a.ts", old_string: "x", new_string: "y" } }]);
  const run = tools.find((t) => t.name === "run")!;
  expect(await run.handler({ command: "make" }, {})).toEqual({ content: [{ type: "text", text: "run answered" }], isError: true });
});

test("reads and searches go ahead, writes and commands are asked by mode, and calls read like the built-ins", async () => {
  expect(["read", "glob", "grep"].map((t) => workerDecision(`mcp__wisp__${t}`, "default"))).toEqual(["allow", "allow", "allow"]);
  expect(["write", "edit", "run"].map((t) => workerDecision(`mcp__wisp__${t}`, "default"))).toEqual(["ask", "ask", "ask"]);
  expect(["write", "edit", "run"].map((t) => workerDecision(`mcp__wisp__${t}`, "acceptEdits"))).toEqual(["allow", "allow", "ask"]);
  expect(["write", "edit", "run", "read"].map((t) => workerDecision(`mcp__wisp__${t}`, "plan"))).toEqual(["deny", "deny", "deny", "allow"]);
  expect(shownTool("mcp__wisp__run")).toBe("Bash");
  expect(shownTool("mcp__other__run")).toBe("mcp__other__run");

  using dir = tempDir();
  const seen: { options?: any } = {};
  const out: DriverOutput[] = [];
  const messages = [{ type: "assistant", parent_tool_use_id: null, message: { id: "m1", model: "claude-main", content: [{ type: "tool_use", id: "T1", name: "mcp__wisp__edit", input: { file_path: "/srv/work/app/src/a.ts", old_string: "x", new_string: "y" } }] }, ...S }];
  const driver = claudeDriver(context(dir.path, [], out), { keepApiKey: false, query: recorded(messages, seen) });
  driver.prompt("go");
  const end = Date.now() + 2000;
  while (!out.some((o) => o.type === "tool_call") && Date.now() < end) await Bun.sleep(5);
  expect(out.find((o) => o.type === "tool_call")).toMatchObject({ name: "Edit", title: "Edit src/a.ts" });
  const signal = new AbortController().signal;
  expect(await seen.options.canUseTool("mcp__wisp__read", { file_path: "a" }, { signal, toolUseID: "R1" })).toEqual({ behavior: "allow" });
  const asked = seen.options.canUseTool("mcp__wisp__run", { command: "make test" }, { signal, toolUseID: "B1", title: "wisp - run (MCP)" });
  await Bun.sleep(5);
  const ask = out.find((o) => o.type === "asked");
  expect(ask).toMatchObject({ type: "asked", call: "B1", title: "Bash: make test" });
  driver.answer((ask as { ask: string }).ask, "allow");
  expect(await asked).toEqual({ behavior: "allow" });
  await driver.stop();
});
