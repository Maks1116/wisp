import { afterEach, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { knownCores, rememberCore } from "../src/client/cores.ts";
import { clientFolder } from "../src/client/identity.ts";
import { remoteLayer } from "../src/core/remote.ts";
import { REPLACED } from "../src/core/workers.ts";
import { joinCommand, uniqueName } from "../src/worker/join.ts";
import { realRoot } from "../src/worker/paths.ts";
import { type FakeCore, startFake, tempDir, type Watched } from "./support/harness.ts";

let dir: ReturnType<typeof tempDir>;
let fake: FakeCore | undefined;
const stops: AbortController[] = [];

afterEach(async () => {
  for (const s of stops.splice(0)) s.abort();
  await fake?.core.stop();
  fake = undefined;
  dir[Symbol.dispose]();
});

async function until<T>(get: () => T | undefined | Promise<T | undefined>, ms = 5000): Promise<T> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const got = await get();
    if (got !== undefined && got !== false) return got;
    await Bun.sleep(10);
  }
  throw new Error("timed out");
}

async function setup() {
  dir = tempDir();
  fake = await startFake(join(dir.path, "core"), { remote: { listen: "127.0.0.1:0" }, remoteLayer: remoteLayer() });
  const owner = await fake.client();
  const folder = join(dir.path, "device");
  const project = (name: string) => {
    const path = join(dir.path, name);
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, "a.txt"), `${name}\n`);
    return realRoot(path);
  };
  return { owner, folder, project };
}

/** A `wisp join` run in this process, with what it said. */
function run(argv: string[], folder: string, cwd: string) {
  const stop = new AbortController();
  stops.push(stop);
  const lines: string[] = [];
  const done = joinCommand(argv, {
    out: (l) => lines.push(l),
    err: (l) => lines.push(l),
    folder,
    cwd,
    signal: stop.signal,
  });
  return { lines, done, stop, offered: () => until(() => lines.some((l) => l.includes(" is shared as "))) };
}

async function said(owner: Watched, n: number) {
  return until(() => {
    const messages = owner.events().filter((e) => e.type === "message");
    return messages.length >= n ? JSON.parse((messages[n - 1] as { text: string }).text) : undefined;
  });
}

test("wisp join with a ticket pairs, keeps the core under its own name made unique, offers this folder and serves it", async () => {
  const { owner, folder, project } = await setup();
  rememberCore(folder, { name: hostname(), key: "ab".repeat(32), addresses: ["ws://192.0.2.1:1/"], added: 0 });
  const { ticket } = (await owner.request({ type: "create_ticket", approver: false, worker: true })) as unknown as {
    ticket: string;
  };
  const root = project("proj");
  const joined = run([ticket, "--name", "box"], folder, root);
  await joined.offered();
  expect(knownCores(folder).map((c) => c.name)).toEqual([hostname(), `${hostname()}-2`]);
  expect(joined.lines.some((l) => l === `sharing ${root} with ${hostname()}-2 while this runs. ctrl+c - stop`)).toBe(
    true,
  );
  const workers = await until(async () => (await owner.request({ type: "core_info" })).workers);
  expect(workers).toMatchObject([{ name: "box", root }]);
  const { session } = await owner.request({ type: "create_session", cwd: root, worker: "box" });
  await owner.request({ type: "attach", session: session.id, from: 0 });
  await owner.request({ type: "prompt", session: session.id, text: 'work read {"file_path":"a.txt"}' });
  expect(await said(owner, 1)).toEqual({ ok: true, text: "     1\tproj" });
  joined.stop.abort();
  expect(await joined.done).toBe(0);

  // Later, from any folder, without a ticket: the stored pairing, the device's name as the worker's.
  const other = project("elsewhere");
  const again = run(["--core", `${hostname()}-2`], folder, other);
  await again.offered();
  expect(
    await until(async () => (await owner.request({ type: "core_info" })).workers?.find((w) => w.root === other)),
  ).toMatchObject({ name: "box" });
  const refused = owner.request({ type: "prompt", session: session.id, text: 'work read {"file_path":"a.txt"}' });
  await expect(refused).rejects.toThrow(`folder not shared: box shares ${other} now`);
});

test("a second join of the same device takes over, and the first says why and stops", async () => {
  const { owner, folder, project } = await setup();
  const { ticket } = (await owner.request({ type: "create_ticket", approver: false, worker: true })) as unknown as {
    ticket: string;
  };
  const first = run([ticket], folder, project("one"));
  await first.offered();
  const second = run([], folder, project("two"));
  await second.offered();
  expect(await first.done).toBe(1);
  expect(first.lines.at(-1)).toBe(`wisp join stops: ${REPLACED}`);
  expect((await owner.request({ type: "core_info" })).workers).toMatchObject([
    { root: join(realRoot(dir.path), "two") },
  ]);
});

test("join without a ticket names what it needs, and Windows keeps the pairing in AppData", async () => {
  const { folder, project } = await setup();
  const root = project("p");
  const none = run([], folder, root);
  expect(await none.done).toBe(1);
  expect(none.lines).toEqual([
    "wisp join shares a folder of this computer with someone's wisp, for Claude to work in.",
    "Ask the person who runs it for an invite: they type /invite in wisp and send it to you.",
    "Then run, in your project folder: wisp join <invite>",
  ]);
  for (const name of ["a", "b"])
    rememberCore(folder, {
      name,
      key: (name === "a" ? "aa" : "bb").repeat(32),
      addresses: ["ws://192.0.2.1:1/"],
      added: 0,
    });
  const two = run([], folder, root);
  expect(await two.done).toBe(1);
  expect(two.lines[0]).toBe("wisp join: paired with more than one computer: give one with --core NAME (a, b)");
  const missing = run(["--core", "c"], folder, root);
  expect(await missing.done).toBe(1);
  expect(missing.lines[0]).toBe("wisp join: no computer named c. Paired with: a, b");
  expect(await run(["--dir", join(root, "nope")], folder, root).done).toBe(2);
  expect(uniqueName("box", ["box", "box-2"])).toBe("box-3");
  expect(clientFolder({ APPDATA: "C:\\Users\\Ann\\AppData\\Roaming" }, "win32")).toBe(
    "C:\\Users\\Ann\\AppData\\Roaming\\wisp",
  );
});
