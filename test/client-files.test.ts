import { expect, test } from "bun:test";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { knownCores, rememberCore } from "../src/client/cores.ts";
import { createFile, replaceFile } from "../src/client/durable.ts";
import { deviceKey } from "../src/client/identity.ts";
import { tempDir } from "./support/harness.ts";

test("the pinned keys are replaced whole, 0600, past a stale temp file left by a crash", () => {
  using dir = tempDir();
  const folder = join(dir.path, "client");
  rememberCore(folder, { name: "home", key: "ab".repeat(32), addresses: ["ws://10.0.0.2:7420/"], added: 1 });
  writeFileSync(join(folder, "cores.json.tmp"), "half a write", { mode: 0o644 });
  rememberCore(folder, { name: "work", key: "cd".repeat(32), addresses: ["ws://10.0.0.3:7420/"], added: 2 });
  expect(knownCores(folder).map((c) => c.name)).toEqual(["home", "work"]);
  expect(statSync(join(folder, "cores.json")).mode & 0o777).toBe(0o600);
  expect(existsSync(join(folder, "cores.json.tmp"))).toBe(false);
});

test("the device key is created once, 0600, and never replaced", () => {
  using dir = tempDir();
  const folder = join(dir.path, "client");
  writeFileSync(join(dir.path, "device.key.tmp"), "stale");
  const first = deviceKey(folder);
  expect(deviceKey(folder).publicKey).toEqual(first.publicKey);
  expect(statSync(join(folder, "device.key")).mode & 0o777).toBe(0o600);
  expect(() => createFile(join(folder, "device.key"), "other")).toThrow();
  expect(existsSync(join(folder, "device.key.tmp"))).toBe(false);
  replaceFile(join(dir.path, "x"), "one");
  replaceFile(join(dir.path, "x"), "two");
  expect(readFileSync(join(dir.path, "x"), "utf8")).toBe("two");
});
