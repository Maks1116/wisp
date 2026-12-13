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
    // Named, so the folders test/support/isolate.ts set are the ones the child sees.
    env: { ...process.env },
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

test("one core per socket: a second exits 3. A stale socket is replaced. Stop leaves nothing behind", async () => {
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
      expect(await new Response(third.stderr).text()).toMatch(/^\d{4}-\d\d-\d\dT[\d:.]+Z core [0-9a-f]{12} listening/);
    } finally {
      third.kill("SIGKILL");
    }
  } finally {
    first.kill("SIGKILL");
  }
});

test("one core per data folder: a second on another socket exits 3 until the first is gone", async () => {
  using dir = tempDir();
  const data = join(dir.path, "data");
  const core = (socket: string) =>
    Bun.spawn([process.execPath, MAIN, "core", "--data", data, "--socket", join(dir.path, socket)], {
      stdout: "pipe",
      stderr: "pipe",
    });
  const first = core("a.sock");
  try {
    (await waitForSocket(join(dir.path, "a.sock"))).close();
    const second = core("b.sock");
    expect(await second.exited).toBe(3);
    expect(await new Response(second.stderr).text()).toContain(`(pid ${first.pid}) is already using ${data}`);
    expect(existsSync(join(dir.path, "b.sock"))).toBe(false);

    first.kill("SIGKILL");
    await first.exited;
    const third = core("b.sock");
    try {
      const conn = await waitForSocket(join(dir.path, "b.sock"));
      await conn.request({ type: "shutdown" });
      expect(await third.exited).toBe(0);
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
  // The socket goes before the last line is written, which a loaded machine shows.
  const log = () => readFileSync(join(data, "core.log"), "utf8");
  for (let i = 0; i < 100 && !log().includes("core stopped"); i++) await Bun.sleep(20);
  expect(log()).toContain("core stopped");
});

test("bare wisp prints usage", async () => {
  const proc = Bun.spawn([process.execPath, MAIN], { stdout: "pipe" });
  expect(await proc.exited).toBe(0);
  expect(await new Response(proc.stdout).text()).toContain("usage:");
});
