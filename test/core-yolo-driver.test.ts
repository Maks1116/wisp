import { expect, test } from "bun:test";
import { join } from "node:path";
import type { query as sdkQuery } from "@anthropic-ai/claude-agent-sdk";
import { claudeDriver } from "../src/core/claude.ts";
import { workerDecision } from "../src/core/claude-worker.ts";
import type { DriverContext, DriverOutput } from "../src/core/driver.ts";
import { tempDir } from "./support/harness.ts";

// yolo on another computer is wisp's own decision there: Claude Code on the core's machine keeps asking.

/** A Claude Code that keeps its options, says it started in `mode`, and waits to be closed. */
function recorded(seen: { options?: any }, mode: string) {
  return ((params: { options: unknown }) => {
    seen.options = params.options;
    let closed = false;
    const init = { type: "system", subtype: "init", session_id: "cs", uuid: "u", model: "m", permissionMode: mode };
    const gen = (async function* () {
      yield init;
      while (!closed) await Bun.sleep(5);
    })();
    return Object.assign(gen, {
      close: () => {
        closed = true;
      },
      interrupt: async () => {},
      setPermissionMode: async (m: string) => ({ mode: m }),
      getContextUsage: async () => Promise.reject(new Error("not in tests")),
    });
  }) as unknown as typeof sdkQuery;
}

function context(dir: string, out: DriverOutput[], reach: "all" | "own"): DriverContext {
  return {
    session: "s1",
    agent: "a1",
    cwd: "/srv/work/app",
    blobs: dir,
    chosen: { mode: "bypassPermissions" },
    remember() {},
    emit: (o) => void out.push(o),
    worker: {
      name: "box",
      os: "linux",
      scratch: join(dir, "scratch", "s1"),
      reach,
      call: async () => ({ ok: true, text: "" }),
    },
  };
}

test("a session in yolo on another computer starts Claude Code in its default mode, and still says yolo", async () => {
  using dir = tempDir();
  const seen: { options?: any } = {};
  const out: DriverOutput[] = [];
  const driver = claudeDriver(context(dir.path, out, "own"), { keepApiKey: false, query: recorded(seen, "default") });
  driver.prompt("hi");
  const end = Date.now() + 2000;
  while (!out.some((o) => o.type === "agent_mode") && Date.now() < end) await Bun.sleep(5);
  expect(seen.options.permissionMode).toBe("default");
  expect(seen.options.allowDangerouslySkipPermissions).toBeUndefined();
  expect(out.find((o) => o.type === "agent_mode")).toEqual({ type: "agent_mode", mode: "bypassPermissions" });
  expect(await driver.configure({ mode: "default" })).toEqual({ mode: "default" });
  expect(await driver.configure({ mode: "bypassPermissions" })).toEqual({ mode: "bypassPermissions" });
  await driver.stop();
});

test("yolo runs that computer's tools unasked, and still asks for the rest and denies what is never allowed", () => {
  expect(["write", "edit", "run"].map((t) => workerDecision(`mcp__wisp__${t}`, "bypassPermissions"))).toEqual([
    "allow",
    "allow",
    "allow",
  ]);
  expect(workerDecision("Bash", "bypassPermissions")).toBe("deny");
  expect(workerDecision("Agent", "bypassPermissions")).toBe("ask");
});
