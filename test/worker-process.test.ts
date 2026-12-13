import { afterEach, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { rememberCore } from "../src/client/cores.ts";
import { deviceKey } from "../src/client/identity.ts";
import { remoteLayer } from "../src/core/remote.ts";
import { toHex } from "../src/wire/bytes.ts";
import { type FakeCore, startFake, tempDir, type Watched } from "./support/harness.ts";

let dir: ReturnType<typeof tempDir>;
let fake: FakeCore | undefined;
let worker: ReturnType<typeof Bun.spawn> | undefined;

afterEach(async () => {
  worker?.kill();
  await worker?.exited;
  worker = undefined;
  await fake?.core.stop();
  fake = undefined;
  dir[Symbol.dispose]();
});

async function until<T>(get: () => Promise<T | undefined>, ms = 8000): Promise<T> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const got = await get();
    if (got !== undefined) return got;
    await Bun.sleep(25);
  }
  throw new Error("timed out");
}

async function said(owner: Watched, n: number) {
  return until(async () => {
    const messages = owner.events().filter((e) => e.type === "message");
    return messages.length >= n ? JSON.parse((messages[n - 1] as { text: string }).text) : undefined;
  });
}

test("wisp worker pairs as a device, offers its folder, runs a session's tools there and keeps them inside", async () => {
  dir = tempDir();
  fake = await startFake(join(dir.path, "core"), { remote: { listen: "127.0.0.1:0" }, remoteLayer: remoteLayer() });
  const owner = await fake.client();
  const info = await owner.request({ type: "core_info" });
  // The worker machine: its own config folder with a device key and the core it paired with.
  const config = join(dir.path, "worker-config");
  const keys = deviceKey(join(config, "wisp"));
  rememberCore(join(config, "wisp"), {
    name: "main",
    key: info.remote!.key!,
    addresses: [`ws://${info.remote!.address}/`],
    added: Date.now(),
  });
  await owner.request({ type: "approve_device", key: toHex(keys.publicKey), name: "box" });
  const id = (await owner.request({ type: "list_devices" })) as unknown as { devices: { id: string }[] };
  await owner.request({ type: "set_device", device: id.devices[0]!.id, worker: true });
  const root = join(dir.path, "project");
  mkdirSync(join(root, "app"), { recursive: true });
  writeFileSync(join(root, "app", "a.txt"), "alpha\nbeta\n");
  writeFileSync(join(dir.path, "secret.txt"), "secret\n");

  worker = Bun.spawn(
    ["bun", join(import.meta.dir, "..", "src", "main.ts"), "worker", "--core", "main", "--dir", root, "--name", "box"],
    {
      env: { ...process.env, XDG_CONFIG_HOME: config },
      stdout: "ignore",
      stderr: "pipe",
    },
  );
  const listed = await until(async () => (await owner.request({ type: "core_info" })).workers);
  expect(listed).toEqual([
    { name: "box", os: process.platform, root, device: id.devices[0]!.id, shell: "a POSIX shell (sh)" },
  ]);

  const { session } = await owner.request({ type: "create_session", cwd: join(root, "app"), worker: "box" });
  await owner.request({ type: "attach", session: session.id, from: 0 });
  const prompt = (text: string) => owner.request({ type: "prompt", session: session.id, text });
  await prompt('work read {"file_path":"a.txt"}');
  expect(await said(owner, 1)).toEqual({ ok: true, text: "     1\talpha\n     2\tbeta" });
  await prompt('work edit {"file_path":"a.txt","old_string":"beta","new_string":"gamma"}');
  expect((await said(owner, 2)).ok).toBe(true);
  expect(readFileSync(join(root, "app", "a.txt"), "utf8")).toBe("alpha\ngamma\n");
  await prompt('work read {"file_path":"../../secret.txt"}');
  expect((await said(owner, 3)).text).toContain("outside the shared folder");
  await prompt('work run {"command":"pwd"}');
  expect(await said(owner, 4)).toEqual({ ok: true, text: join(root, "app") });

  worker.kill();
  await worker.exited;
  await until(async () => ((await owner.request({ type: "core_info" })).workers ? undefined : true));
  await prompt('work glob {"pattern":"*"}');
  expect((await said(owner, 5)).text).toContain("is not connected");
});
