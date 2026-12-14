import { expect, test } from "bun:test";
import { join } from "node:path";
import type { query as sdkQuery } from "@anthropic-ai/claude-agent-sdk";
import { claudeDriver } from "../src/core/claude.ts";
import { type FileToolsAround, fileTools, sendDecision } from "../src/core/claude-files.ts";
import type { DriverContext, DriverOutput, SessionFiles } from "../src/core/driver.ts";
import { tempDir } from "./support/harness.ts";

type Ran = { runs: number; asked: string[] };

function around(asks: boolean, mode: string, answer: boolean, ran: Ran): FileToolsAround {
  const files: SessionFiles = {
    computers: () => "lab: this session's own computer",
    prepare: async (input) =>
      input.to === "ghost"
        ? { refused: "No computer named ghost" }
        : {
            title: "send a.zip to nook   1.0 kB",
            asks,
            run: async (call) => {
              ran.runs++;
              return { ok: true, text: `sent under ${call}` };
            },
          },
  };
  return {
    files,
    mode: () => mode,
    stopped: () => new AbortController().signal,
    callOf: () => "toolu_1",
    ask: async (call, title) => {
      ran.asked.push(`${call} ${title}`);
      return answer;
    },
  };
}

const run = async (a: FileToolsAround, input: Record<string, unknown>) => {
  const send = fileTools(a).find((t) => t.name === "send_file")!;
  return (await send.handler(input, {})) as { content: { text: string }[]; isError?: boolean };
};

test("a send follows the mode as a file edit does, and another person's computer is asked about in every mode", async () => {
  expect(["default", "auto", "plan", "dontAsk", "acceptEdits", "bypassPermissions"].map(sendDecision)).toEqual([
    "ask",
    "ask",
    "deny",
    "deny",
    "allow",
    "allow",
  ]);
  const same: Ran = { runs: 0, asked: [] };
  expect((await run(around(false, "acceptEdits", false, same), { path: "a.zip", to: "box" })).content[0]!.text).toBe(
    "sent under toolu_1",
  );
  expect(same.asked).toEqual([]);
  const plan: Ran = { runs: 0, asked: [] };
  const refused = await run(around(false, "plan", true, plan), { path: "a.zip", to: "box" });
  expect(refused).toMatchObject({ isError: true });
  expect(plan.runs).toBe(0);
  const guest: Ran = { runs: 0, asked: [] };
  await run(around(true, "bypassPermissions", true, guest), { path: "a.zip", to: "nook" });
  expect(guest).toEqual({ runs: 1, asked: ["toolu_1 send a.zip to nook   1.0 kB"] });
  const no: Ran = { runs: 0, asked: [] };
  const rejected = await run(around(true, "acceptEdits", false, no), { path: "a.zip", to: "nook" });
  expect(rejected).toMatchObject({ isError: true, content: [{ text: "The person did not let it be sent." }] });
  expect(no.runs).toBe(0);
  const nowhere = await run(around(true, "default", true, no), { path: "a.zip", to: "ghost" });
  expect(nowhere).toMatchObject({ isError: true, content: [{ text: "No computer named ghost" }] });
});

function recorded(seen: { options?: any }) {
  return ((params: { options: unknown }) => {
    seen.options = params.options;
    let closed = false;
    const gen = (async function* () {
      while (!closed) await Bun.sleep(5);
      yield* [];
    })();
    return Object.assign(gen, {
      close: () => {
        closed = true;
      },
      interrupt: async () => {},
    });
  }) as unknown as typeof sdkQuery;
}

async function started(ctx: Partial<DriverContext>) {
  using dir = tempDir();
  const out: DriverOutput[] = [];
  const seen: { options?: any } = {};
  const files: SessionFiles = { computers: () => "", prepare: async () => ({ refused: "no" }) };
  const driver = claudeDriver(
    {
      session: "s1",
      agent: "a1",
      cwd: "/srv/work",
      blobs: dir.path,
      chosen: {},
      remember() {},
      emit: (o) => void out.push(o),
      files,
      ...ctx,
    },
    { keepApiKey: false, query: recorded(seen) },
  );
  driver.prompt("hi");
  const end = Date.now() + 2000;
  while (!seen.options && Date.now() < end) await Bun.sleep(5);
  await driver.stop();
  return seen.options;
}

test("a session here gets the two tools beside Claude Code's own, and one elsewhere gets them with the worker's", async () => {
  const here = await started({});
  expect(Object.keys(here.mcpServers)).toEqual(["wisp"]);
  expect(here.tools).toBeUndefined();
  expect(here.strictMcpConfig).toBeUndefined();
  expect(
    await here.canUseTool("mcp__wisp__send_file", {}, { signal: new AbortController().signal, toolUseID: "t" }),
  ).toEqual({
    behavior: "allow",
  });
  using dir = tempDir();
  const there = await started({
    worker: {
      name: "box",
      os: "linux",
      scratch: join(dir.path, "s"),
      reach: "all",
      call: async () => ({ ok: true, text: "" }),
    },
  });
  const names = (there.mcpServers.wisp.instance as { _registeredTools: Record<string, unknown> })._registeredTools;
  expect(Object.keys(names)).toContain("send_file");
  expect(Object.keys(names)).toContain("computers");
  expect(Object.keys(names)).toContain("read");
});
