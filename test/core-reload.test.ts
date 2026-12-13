import { afterEach, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Status } from "../src/client/connection.ts";
import { readConfig } from "../src/core/config.ts";
import type { Baseline } from "../src/core/server.ts";
import { type FakeCore, isEvent, startFake, tempDir, type Watched } from "./support/harness.ts";

let dir: ReturnType<typeof tempDir>;
let fake: FakeCore | undefined;

afterEach(async () => {
  await fake?.core.stop();
  fake = undefined;
  dir[Symbol.dispose]();
});

const BASELINE: Baseline = {
  models: [
    { id: "default", name: "Default", resolved: "fake-1" },
    { id: "fake-2", name: "Two" },
  ],
  model: "default",
};

/** A core reading `config.toml` in the temp folder, watching it every 10 ms. */
async function setup(toml: string, extra: Parameters<typeof startFake>[1] = {}) {
  const path = join(dir.path, "config.toml");
  if (toml) writeFileSync(path, toml);
  const read = readConfig(path, false);
  if (!read.ok) throw new Error(read.problem);
  fake = await startFake(join(dir.path, "core"), {
    ...read.config,
    config: path,
    reload: () => readConfig(path, false),
    watchMs: 10,
    baseline: async () => BASELINE,
    ...extra,
  });
  return { path, c: await fake.client() };
}

async function until(check: () => boolean, ms = 2000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out");
    await Bun.sleep(5);
  }
}

const last = <T extends Status["type"]>(c: Watched, type: T) =>
  c.statuses.findLast((s): s is Extract<Status, { type: T }> => s.type === type);

test("an edited config applies [agent] and [profiles] without a restart, pushed to every client", async () => {
  dir = tempDir();
  mkdirSync(join(dir.path, "work"));
  const { path, c } = await setup("");
  const before = await c.request({ type: "create_session", cwd: dir.path });
  const pushes = c.statuses.length;
  writeFileSync(
    path,
    `[agent]\nmodel = "fake-2"\nprofile = "work"\n[profiles.work]\ndir = "${join(dir.path, "work")}"\nlabel = "Work"\n`,
  );
  await until(
    () =>
      last(c, "profiles")?.profiles.length === 2 &&
      c.statuses.length > pushes &&
      last(c, "core_info")?.defaults.model === "fake-2",
  );
  expect(last(c, "profiles")!.profiles[1]).toMatchObject({ id: "work", label: "Work", available: true });
  expect(last(c, "core_info")!.defaults).toMatchObject({ model: "fake-2", profile: "work" });
  await until(() => last(c, "agent_defaults")?.model === "fake-2");
  expect(last(c, "agent_defaults")).toMatchObject({ model: "fake-2", modelName: "Two", profile: "work" });
  const after = await c.request({ type: "create_session", cwd: dir.path });
  expect(after.session.agents[0]).toMatchObject({ model: "fake-2", profile: "work" });
  const kept = (await c.request({ type: "list_sessions" })).sessions.find((s) => s.id === before.session.id)!;
  expect(kept.agents[0]).toMatchObject({ model: "default", profile: "default" });
  expect(fake!.notes.some((n) => n.includes("config reloaded"))).toBe(true);
});

test("a half-written config keeps the values in force and says so in the core log", async () => {
  dir = tempDir();
  const { path, c } = await setup('[agent]\nmodel = "fake-2"\n');
  writeFileSync(path, '[agent]\nmodel = "fak');
  await until(() => fake!.notes.some((n) => n.includes("kept the settings in force")));
  expect((await c.request({ type: "core_info" })).defaults.model).toBe("fake-2");
  writeFileSync(path, '[agent]\nmode = "plan"\n');
  await until(() => last(c, "core_info")?.defaults.mode === "plan");
  expect(last(c, "core_info")!.defaults.model).toBeUndefined();
});

test("a removed profile is no longer offered, yet a session on it keeps running there", async () => {
  dir = tempDir();
  mkdirSync(join(dir.path, "work"));
  const { path, c } = await setup(`[profiles.work]\ndir = "${join(dir.path, "work")}"\n`);
  const { session } = await c.request({ type: "create_session", cwd: dir.path });
  await c.request({ type: "attach", session: session.id, from: 0 });
  await c.request({ type: "configure_agent", session: session.id, profile: "work" });
  writeFileSync(path, "");
  await until(() => last(c, "profiles")?.profiles.length === 1);
  const { seq } = await c.request({ type: "prompt", session: session.id, text: "heavy" });
  await c.waitFor(isEvent("message", (e) => e.seq > seq && e.text === "Done on work"));
  expect(fake!.factory.drivers[0]!.spec?.dir).toBe(join(dir.path, "work"));
  const other = await c.request({ type: "create_session", cwd: dir.path });
  await expect(
    c.request({ type: "configure_agent", session: other.session.id, profile: "work" }),
  ).rejects.toMatchObject({ code: "bad_request" });
});

test("refresh_profile asks a profile again after the owner signed in, and pushes what it found", async () => {
  dir = tempDir();
  mkdirSync(join(dir.path, "work"));
  let signedIn = false;
  const forgot: string[] = [];
  const { c } = await setup(`[profiles.work]\ndir = "${join(dir.path, "work")}"\n`, {
    account: async (p) => (p.id === "work" && signedIn ? { plan: "max" } : undefined),
    forget: (p) => void forgot.push(p.id),
  });
  expect((await c.request({ type: "core_info" })).profiles[1]!.account).toBeUndefined();
  signedIn = true;
  expect(await c.request({ type: "refresh_profile", profile: "work" })).toEqual({ type: "done" });
  expect(forgot).toEqual(["work"]);
  await until(() => last(c, "profiles")?.profiles[1]?.account?.plan === "max");
  await expect(c.request({ type: "refresh_profile", profile: "nope" })).rejects.toMatchObject({ code: "bad_request" });
});

test("core_info names the config file by its absolute path and says whether it exists", async () => {
  dir = tempDir();
  const { path, c } = await setup("");
  expect(await c.request({ type: "core_info" })).toMatchObject({ config: path, configExists: false });
  writeFileSync(path, "[agent]\n");
  await until(() => last(c, "core_info")?.configExists === true);
});
