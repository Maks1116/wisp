import { expect, test } from "bun:test";
import type { SpawnOptions, query as sdkQuery } from "@anthropic-ai/claude-agent-sdk";
import { claudeDriver } from "../src/core/claude.ts";
import type { DriverOutput } from "../src/core/driver.ts";
import { type Run, runSync, Units } from "../src/units.ts";
import { tempDir } from "./support/harness.ts";

/** A systemd that answers from `answers` by the command's words, and keeps every command it was given. */
function manager(answers: Record<string, { code?: number; out?: string } | (() => { code?: number; out?: string })>) {
  const calls: string[] = [];
  const run: Run = (cmd) => {
    const line = cmd.join(" ");
    calls.push(line);
    const key = Object.keys(answers).find((k) => line.includes(k));
    const got = key === undefined ? {} : answers[key]!;
    const a = typeof got === "function" ? got() : got;
    return { code: a.code ?? 0, out: a.out ?? "" };
  };
  return { run, calls };
}

const CORE = ["/usr/bin/bun", "main.ts", "core"];

test("systemctl sees the environment as it is now, so a test's own runtime folder hides the owner's manager", () => {
  process.env.WISP_UNITS_PROBE = "now";
  try {
    expect(runSync(["sh", "-c", "echo $WISP_UNITS_PROBE"]).out).toBe("now");
    expect(runSync(["sh", "-c", "echo $WISP_UNITS_PROBE"], { WISP_UNITS_PROBE: "given" }).out).toBe("given");
  } finally {
    delete process.env.WISP_UNITS_PROBE;
  }
  expect(runSync(["/nonexistent/systemctl"]).code).toBe(127);
});

test("without a user manager every command stays as it was, and the manager is asked once", () => {
  for (const [platform, env, answers] of [
    ["darwin", {}, {}],
    ["win32", {}, {}],
    ["linux", { WISP_SYSTEMD: "off" }, {}],
    ["linux", {}, { "--property=Version": { code: 1 } }],
  ] as const) {
    const m = manager(answers);
    const u = new Units({ run: m.run, platform, env });
    expect(u.core(CORE)).toEqual(CORE);
    expect(u.slice("abc123")).toBeUndefined();
    expect(u.agent("abc123", "a1", ["claude"])).toBeUndefined();
    u.stopSession("abc123");
    expect(m.calls.length).toBeLessThanOrEqual(1);
  }
});

test("the core starts in a scope of its own that the memory killer passes over", () => {
  const free = manager({ "is-active": { code: 3 } });
  const u = new Units({ run: free.run, platform: "linux", env: {}, pid: 77 });
  expect(u.core(CORE)).toEqual([
    "systemd-run",
    "--user",
    "--scope",
    "--collect",
    "--quiet",
    "--unit=wisp-core",
    "--property=ManagedOOMPreference=avoid",
    "--",
    ...CORE,
  ]);
  expect(free.calls.filter((c) => c.includes("--property=Version"))).toHaveLength(1);
  expect(free.calls).toContain("systemctl --user is-active --quiet wisp-core.scope");

  // A core already in wisp-core: this one is named for its starter.
  const taken = manager({ "is-active": { code: 0 } });
  const v = new Units({ run: taken.run, platform: "linux", env: { WISP_UNIT_PREFIX: "wisp-test-9" }, pid: 77 });
  expect(v.core(CORE)).toContain("--unit=wisp-test-9-core-77");
  expect(taken.calls).toContain("systemctl --user is-active --quiet wisp-test-9-core.scope");
  // A prefix that is no unit name is not taken.
  expect(new Units({ run: taken.run, platform: "linux", env: { WISP_UNIT_PREFIX: "../x y" } }).prefix).toBe("wisp");
});

test("each agent process gets a new scope in its session's slice, and a session's end stops the slice", () => {
  const m = manager({});
  const u = new Units({ run: m.run, platform: "linux", env: {}, now: () => 35 });
  const one = u.agent("3fa9c0e1b2d4", "a1", ["/bin/claude", "--print"])!;
  const two = u.agent("3fa9c0e1b2d4", "a1", ["/bin/claude", "--print"])!;
  expect(one).toEqual({
    scope: "wisp-session-3fa9c0e1b2d4-a1-z0.scope",
    command: [
      "systemd-run",
      "--user",
      "--scope",
      "--quiet",
      "--unit=wisp-session-3fa9c0e1b2d4-a1-z0.scope",
      "--slice=wisp-session-3fa9c0e1b2d4.slice",
      "--property=TimeoutStopSec=5s",
      "--",
      "/bin/claude",
      "--print",
    ],
  });
  expect(two.scope).toBe("wisp-session-3fa9c0e1b2d4-a1-z1.scope");
  // Ids that could say more than a name are left where they are.
  expect(u.agent("../etc", "a1", ["claude"])).toBeUndefined();
  expect(u.agent("abc", "a 1", ["claude"])).toBeUndefined();

  u.stopSession("3fa9c0e1b2d4");
  expect(m.calls).toContain("systemctl --user stop --no-block wisp-session-3fa9c0e1b2d4.slice");
  expect(m.calls).toContain("systemctl --user reset-failed wisp-session-3fa9c0e1b2d4-*.scope");
});

test("the memory killer's work is told from any other end", async () => {
  const sleep = async () => {};
  const states = ["deactivating\n", "failed\noom-kill"];
  const oom = manager({ ActiveState: () => ({ out: states.shift() ?? "inactive\nsuccess" }) });
  expect(await new Units({ run: oom.run, platform: "linux", env: {}, sleep }).outOfMemory("s.scope")).toBe(true);
  expect(oom.calls).toContain("systemctl --user reset-failed s.scope");

  const plain = manager({ ActiveState: { out: "inactive\nsuccess" } });
  expect(await new Units({ run: plain.run, platform: "linux", env: {}, sleep }).outOfMemory("s.scope")).toBe(false);
  // The process ended and its dev server lives on.
  const left = manager({ ActiveState: { out: "active\nsuccess" } });
  expect(await new Units({ run: left.run, platform: "linux", env: {}, sleep }).outOfMemory("s.scope")).toBe(false);
});

/** A Claude Code whose options are kept and whose messages end when `end` is called. */
function ending(seen: { options?: any; end?: () => void }) {
  return ((params: { options: unknown }) => {
    seen.options = params.options;
    let ended = false;
    seen.end = () => {
      ended = true;
    };
    const gen = (async function* (): AsyncGenerator<never> {
      while (!ended) await Bun.sleep(5);
      yield* [];
    })();
    return Object.assign(gen, { close: seen.end, interrupt: async () => {} });
  }) as unknown as typeof sdkQuery;
}

/** Units that place nothing for real: the command runs as given, under a scope name. */
class Placed extends Units {
  override agent(_session: string, _agent: string, command: string[]) {
    return { command, scope: "wisp-session-s1-a1-x.scope" };
  }
}

async function driven(result: string) {
  const m = manager({ ActiveState: { out: result } });
  const out: DriverOutput[] = [];
  const seen: { options?: any; end?: () => void } = {};
  using dir = tempDir();
  const driver = claudeDriver(
    {
      session: "s1",
      agent: "a1",
      cwd: dir.path,
      blobs: dir.path,
      chosen: {},
      remember() {},
      emit: (o) => void out.push(o),
    },
    { keepApiKey: false, query: ending(seen), units: new Placed({ run: m.run, platform: "linux", env: {} }) },
  );
  driver.prompt("go");
  // The SDK's spawn, as the SDK calls it: the process's stderr reaches the driver.
  const child = seen.options.spawnClaudeCodeProcess({
    command: process.execPath,
    args: ["-e", "process.stderr.write('boom')"],
    env: process.env,
    signal: new AbortController().signal,
  } satisfies SpawnOptions);
  await new Promise((done) => child.once("exit", done));
  await Bun.sleep(20);
  seen.end!();
  for (let i = 0; i < 200 && !out.some((o) => o.type === "agent_state" && o.state === "failed"); i++) {
    await Bun.sleep(5);
  }
  await driver.stop();
  return { out, calls: m.calls };
}

test("an agent the memory killer ended reads as stopped, and the session's end stops its slice", async () => {
  const killed = await driven("failed\noom-kill");
  const failed = killed.out.find((o) => o.type === "agent_state" && o.state === "failed");
  expect(failed).toMatchObject({ message: "stopped: out of memory" });
  expect(killed.out.find((o) => o.type === "turn_ended")).toMatchObject({ message: "stopped: out of memory" });
  expect(killed.calls).toContain("systemctl --user stop --no-block wisp-session-s1.slice");

  const ended = await driven("inactive\nsuccess");
  const plain = ended.out.find((o) => o.type === "agent_state" && o.state === "failed");
  expect(plain).toMatchObject({ message: "the Claude Code process ended: boom" });
});
