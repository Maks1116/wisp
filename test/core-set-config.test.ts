import { afterEach, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { editProblem } from "../src/core/config-check.ts";
import { readConfig } from "../src/core/config.ts";
import type { Status } from "../src/client/connection.ts";
import { startFake, tempDir, type FakeCore, type Watched } from "./support/harness.ts";

let dir: ReturnType<typeof tempDir>;
let fake: FakeCore | undefined;

afterEach(async () => {
  await fake?.core.stop();
  fake = undefined;
  dir[Symbol.dispose]();
});

async function setup(toml: string) {
  const path = join(dir.path, "config.toml");
  writeFileSync(path, toml);
  const read = readConfig(path, false);
  if (!read.ok) throw new Error(read.problem);
  fake = await startFake(join(dir.path, "core"), { ...read.config, config: path, reload: () => readConfig(path, false), watchMs: 10_000 });
  return { path, c: await fake.client() };
}

const last = <T extends Status["type"]>(c: Watched, type: T) => c.statuses.findLast((s): s is Extract<Status, { type: T }> => s.type === type);

test("set_config writes one core key keeping the file's comments, and the reload confirms it at once", async () => {
  dir = tempDir();
  const { path, c } = await setup('# mine\n[theme]\nname = "dusk" # the look\n\n[agent]\nmodel = "fake-1" # first\n');
  await c.request({ type: "set_config", edit: { table: "agent", key: "model", value: "fake-2" } });
  expect(readFileSync(path, "utf8")).toBe('# mine\n[theme]\nname = "dusk" # the look\n\n[agent]\nmodel = "fake-2" # first\n');
  await Bun.sleep(5);
  expect(last(c, "core_info")!.defaults.model).toBe("fake-2");
  mkdirSync(join(dir.path, "work"));
  await c.request({ type: "set_config", edit: { table: "profiles.work", key: "dir", value: join(dir.path, "work") } });
  await c.request({ type: "set_config", edit: { table: "profiles.work", key: "label", value: "Work" } });
  await Bun.sleep(5);
  expect(last(c, "profiles")!.profiles.map((p) => p.label ?? p.id)).toEqual(["default", "Work"]);
  await c.request({ type: "set_config", edit: { table: "profiles.work", drop: true } });
  expect(readFileSync(path, "utf8")).not.toContain("work");
  expect(fake!.notes.some((n) => n.startsWith("config: set agent.model by "))).toBe(true);
});

test("set_config refuses what the core does not own, and values it cannot use", async () => {
  dir = tempDir();
  const { path, c } = await setup('[theme]\nname = "dusk"\n');
  for (const edit of [
    { table: "theme", key: "name", value: "x" },
    { table: "agent", key: "colour", value: "x" },
    { table: "agent", key: "switchOnLimit", value: "yes" },
    { table: "agent", key: "profile", value: "nope" },
    { table: "agent", key: "mode", value: "bypassPermissions" },
    { table: "remote", key: "listen", value: "nowhere" },
    { table: "profiles.default", key: "dir", value: "/x" },
    { table: "profiles.default", drop: true },
  ] as const)
    await expect(c.request({ type: "set_config", edit })).rejects.toMatchObject({ code: "bad_request" });
  expect(readFileSync(path, "utf8")).toBe('[theme]\nname = "dusk"\n');
});

test("a remote device may set [agent] and labels, never folders, [remote] or removals", () => {
  const remote = { local: false, allowBypass: false, profiles: ["default", "work"] };
  expect(editProblem({ table: "agent", key: "model", value: "opus" }, remote)).toBeUndefined();
  expect(editProblem({ table: "profiles.work", key: "label", value: "W" }, remote)).toBeUndefined();
  for (const edit of [
    { table: "profiles.work", key: "dir", value: "/x" },
    { table: "remote", key: "listen", value: "0.0.0.0:7000" },
    { table: "remote", key: "showEmail", value: true },
    { table: "profiles.work", drop: true },
  ] as const)
    expect(editProblem(edit, remote)?.code).toBe("local_only");
  expect(editProblem({ table: "remote", key: "listen", value: "[::1]:7000" }, { ...remote, local: true })).toBeUndefined();
});
