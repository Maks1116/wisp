import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildId, buildIdOf } from "../src/build.ts";
import { connect } from "../src/client/connection.ts";
import { type FakeCore, isEvent, startFake, tempDir } from "./support/harness.ts";

const MAIN = join(import.meta.dir, "..", "src", "main.ts");
let dir: ReturnType<typeof tempDir>;
let fake: FakeCore | undefined;
let socket = "";

afterEach(async () => {
  await fake?.core.stop();
  fake = undefined;
  const left = await connect(socket).catch(() => undefined);
  if (left) {
    await left.request({ type: "shutdown" }).catch(() => {});
    await left.closed;
  }
  dir[Symbol.dispose]();
});

function wisp(...args: string[]) {
  const proc = Bun.spawn([process.execPath, MAIN, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env },
  });
  return proc.exited.then(async (code) => ({
    code,
    out: await new Response(proc.stdout).text(),
    err: await new Response(proc.stderr).text(),
  }));
}

test("the build id follows the core's sources and ignores the faces", () => {
  dir = tempDir();
  const write = (path: string, text: string) => {
    mkdirSync(join(dir.path, path, ".."), { recursive: true });
    writeFileSync(join(dir.path, path), text);
  };
  write("package.json", "{}");
  write("src/core/a.ts", "one");
  write("src/tui/b.ts", "x");
  const first = buildIdOf(dir.path);
  expect(first).toMatch(/^[0-9a-f]{12}$/);
  write("src/tui/b.ts", "y");
  expect(buildIdOf(dir.path)).toBe(first);
  write("src/core/a.ts", "two");
  expect(buildIdOf(dir.path)).not.toBe(first);
  expect(buildId()).toBe(buildIdOf(join(import.meta.dir, "..")));
});

test("restart refuses while a turn runs, and --force replaces the core", async () => {
  dir = tempDir();
  fake = await startFake(dir.path);
  socket = fake.socket;
  const c = await fake.client();
  const { session } = await c.request({ type: "create_session", cwd: dir.path });
  await c.request({ type: "attach", session: session.id, from: 0 });
  await c.request({ type: "prompt", session: session.id, text: "hang" });
  await c.waitFor((u) => u.type === "delta");

  const refused = await wisp("restart", "--socket", socket, "--data", fake.data);
  expect(refused.code).toBe(1);
  expect(refused.err).toContain(`a turn is running in ${session.id} (hang)`);
  expect(existsSync(socket)).toBe(true);

  const forced = await wisp("restart", "--socket", socket, "--data", fake.data, "--force");
  expect(forced.code).toBe(0);
  expect(forced.out).toBe(`core ${buildId()} → ${buildId()}\n`);
  await fake.core.stopped;
  fake = undefined;
  expect(await c.waitFor(isEvent("turn_ended"))).toMatchObject({ event: { reason: "failed" } });
  const fresh = await connect(socket);
  expect(fresh.welcome.core).toBe(buildId());
  expect((await fresh.request({ type: "list_sessions" })).sessions.map((s) => s.id)).toEqual([session.id]);
  fresh.close();
});

test("restart with no core running starts one", async () => {
  dir = tempDir();
  socket = join(dir.path, "core.sock");
  const started = await wisp("restart", "--socket", socket, "--data", join(dir.path, "data"));
  expect(started).toMatchObject({ code: 0, out: `core ${buildId()}\n` });
  const again = await wisp("restart", "--socket", socket, "--data", join(dir.path, "data"));
  expect(again.code).toBe(0);
  expect(existsSync(socket)).toBe(true);
});
