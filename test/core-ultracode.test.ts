import { afterEach, expect, test } from "bun:test";
import type { query as sdkQuery } from "@anthropic-ai/claude-agent-sdk";
import { Transcript } from "../src/client/transcript.ts";
import { claudeDriver } from "../src/core/claude.ts";
import type { DriverContext } from "../src/core/driver.ts";
import { type FakeCore, isEvent, startFake, tempDir, type Watched } from "./support/harness.ts";

let dir: ReturnType<typeof tempDir>;
let fake: FakeCore | undefined;

afterEach(async () => {
  await fake?.core.stop();
  fake = undefined;
  dir?.[Symbol.dispose]();
});

async function created(c: Watched): Promise<string> {
  const { session } = await c.request({ type: "create_session", cwd: dir.path });
  await c.request({ type: "attach", session: session.id, from: 0 });
  return session.id;
}

test("ultracode is chosen per session, kept in its log, and off unless a person turns it on", async () => {
  dir = tempDir();
  fake = await startFake(dir.path);
  let c = await fake.client();
  const id = await created(c);
  expect((await c.request({ type: "list_sessions" })).sessions[0]!.agents[0]!.ultracode).toBeUndefined();
  await expect(c.request({ type: "configure_agent", session: id, ultracode: "yes" as never })).rejects.toMatchObject({
    code: "bad_request",
  });
  await c.request({ type: "configure_agent", session: id, ultracode: true });
  await c.waitFor(isEvent("agent_ultracode"));
  expect((await c.request({ type: "list_sessions" })).sessions[0]!.agents[0]!.ultracode).toBe(true);
  const view = new Transcript();
  for (const e of c.events()) view.apply({ type: "event", session: id, event: e });
  expect(view.agents.a1!.ultracode).toBe(true);

  // A restarted core starts the agent with it again.
  c.close();
  await fake.core.stop();
  fake = await startFake(dir.path);
  c = await fake.client();
  await c.request({ type: "attach", session: id, from: 0 });
  const { seq } = await c.request({ type: "prompt", session: id, text: "hello" });
  await c.waitFor(isEvent("agent_state", (e) => e.seq > seq && e.state === "ready"));
  expect(fake.factory.drivers[0]!.chosen.ultracode).toBe(true);
  await c.request({ type: "configure_agent", session: id, ultracode: false });
  await c.waitFor(isEvent("agent_ultracode", (e) => !e.on));
  expect((await c.request({ type: "list_sessions" })).sessions[0]!.agents[0]!.ultracode).toBeUndefined();
  // A new session like this one starts without it.
  const { session } = await c.request({ type: "create_session", cwd: dir.path, like: id });
  expect(session.agents[0]!.ultracode).toBeUndefined();
});

/** A Claude Code that keeps its options and every flag settings call, and waits to be closed. */
function recorded(seen: { options?: any; flags: unknown[] }) {
  return ((params: { options: unknown }) => {
    seen.options = params.options;
    let closed = false;
    const gen = (async function* (): AsyncGenerator<never> {
      while (!closed) await Bun.sleep(5);
      yield* [];
    })();
    return Object.assign(gen, {
      close: () => {
        closed = true;
      },
      interrupt: async () => {},
      applyFlagSettings: async (s: unknown) => void seen.flags.push(s),
    });
  }) as unknown as typeof sdkQuery;
}

function driven(worker: boolean, ultracode?: boolean) {
  const seen: { options?: any; flags: unknown[] } = { flags: [] };
  const ctx: DriverContext = {
    session: "s1",
    agent: "a1",
    cwd: worker ? "/srv/app" : dir.path,
    blobs: dir.path,
    chosen: ultracode ? { ultracode } : {},
    remember() {},
    emit() {},
    ...(worker
      ? {
          worker: {
            name: "box",
            os: "linux",
            scratch: dir.path,
            reach: "all" as const,
            call: async () => ({ ok: true, text: "" }),
          },
        }
      : {}),
  };
  return { seen, driver: claudeDriver(ctx, { keepApiKey: false, query: recorded(seen) }) };
}

test("Claude Code gets ultracode as a session setting, kept through a change of effort", async () => {
  dir = tempDir();
  const on = driven(false, true);
  on.driver.prompt("go");
  expect(on.seen.options.settings).toEqual({ ultracode: true });
  // A level sent alone would turn ultracode off in Claude Code: both keys go together.
  await on.driver.configure({ effort: "high" });
  await on.driver.configure({ ultracode: false });
  await on.driver.configure({ effort: "low" });
  expect(on.seen.flags).toEqual([
    { effortLevel: "high", ultracode: true },
    { ultracode: false },
    { effortLevel: "low" },
  ]);
  await on.driver.stop();

  const off = driven(false);
  off.driver.prompt("go");
  expect(off.seen.options.settings).toBeUndefined();
  await off.driver.stop();

  // A session on another computer runs wisp's tools, not the Workflow tool ultracode needs.
  const away = driven(true);
  await expect(away.driver.configure({ ultracode: true })).rejects.toThrow("only in sessions on the computer");
  await away.driver.stop();
});
