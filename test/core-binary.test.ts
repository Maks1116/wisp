import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { connect, connectOrStart } from "../src/client/connection.ts";
import { tempDir } from "./support/harness.ts";

const MAIN = join(import.meta.dir, "..", "src", "main.ts");

function wisp(dir: string, ...args: string[]) {
  const socket = join(dir, "run", "core.sock");
  return Bun.spawn([process.execPath, MAIN, ...args, "--data", join(dir, "data"), "--socket", socket], {
    stdout: "pipe",
    stderr: "pipe",
  });
}

async function waitForSocket(path: string) {
  for (let i = 0; ; i++) {
    try {
      return await connect(path);
    } catch (error) {
      if (i > 200) throw error;
      await Bun.sleep(25);
    }
  }
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

test("one core per socket: a second exits 3; a stale socket is replaced; stop leaves nothing behind", async () => {
  using dir = tempDir();
  const socket = join(dir.path, "run", "core.sock");
  const first = wisp(dir.path, "core");
  try {
    (await waitForSocket(socket)).close();

    const second = wisp(dir.path, "core");
    expect(await second.exited).toBe(3);
    expect(await new Response(second.stderr).text()).toContain("already running");

    first.kill("SIGKILL");
    await first.exited;
    expect(existsSync(socket)).toBe(true);

    const third = wisp(dir.path, "core");
    try {
      (await waitForSocket(socket)).close();
      await Bun.sleep(50);
      const stop = wisp(dir.path, "stop");
      expect(await stop.exited).toBe(0);
      expect(await third.exited).toBe(0);
      expect(existsSync(socket)).toBe(false);
      expect(alive(third.pid)).toBe(false);
      expect(await new Response(third.stderr).text()).toMatch(/^\d{4}-\d\d-\d\dT[\d:.]+Z core listening/);
    } finally {
      third.kill("SIGKILL");
    }
  } finally {
    first.kill("SIGKILL");
  }
});

test("SIGTERM stops the core cleanly", async () => {
  using dir = tempDir();
  const socket = join(dir.path, "run", "core.sock");
  const core = wisp(dir.path, "core");
  (await waitForSocket(socket)).close();
  core.kill("SIGTERM");
  expect(await core.exited).toBe(0);
  expect(existsSync(socket)).toBe(false);
});

test("connectOrStart starts a detached core that logs to <data>/core.log", async () => {
  using dir = tempDir();
  const socket = join(dir.path, "run", "core.sock");
  const data = join(dir.path, "data");
  const conn = await connectOrStart(socket, data, [process.execPath, MAIN, "core", "--data", data, "--socket", socket]);
  try {
    expect((await conn.request({ type: "list_sessions" })).sessions).toEqual([]);
  } finally {
    await conn.request({ type: "shutdown" });
    await conn.closed;
  }
  for (let i = 0; i < 100 && existsSync(socket); i++) await Bun.sleep(20);
  expect(existsSync(socket)).toBe(false);
  expect(readFileSync(join(data, "core.log"), "utf8")).toContain("core stopped");
});

test("bare wisp prints usage", async () => {
  const proc = Bun.spawn([process.execPath, MAIN], { stdout: "pipe" });
  expect(await proc.exited).toBe(0);
  expect(await new Response(proc.stdout).text()).toContain("usage:");
});
