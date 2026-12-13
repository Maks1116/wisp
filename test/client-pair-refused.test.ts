import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { IMPOSTOR, pair, STRANGE } from "../src/client/channel.ts";
import { pairCommand } from "../src/client/cli.ts";
import { knownCores } from "../src/client/cores.ts";
import { remoteLayer } from "../src/core/remote.ts";
import { fromHex } from "../src/wire/bytes.ts";
import { generateKeyPair } from "../src/wire/noise.ts";
import { answerer } from "./support/answerer.ts";
import { type FakeCore, startFake, tempDir } from "./support/harness.ts";
import { relay } from "./support/relay.ts";

let dir: ReturnType<typeof tempDir>;
let fake: FakeCore | undefined;
const stops: (() => void)[] = [];

afterEach(async () => {
  for (const stop of stops.splice(0)) stop();
  await fake?.core.stop();
  fake = undefined;
  dir[Symbol.dispose]();
});

async function until(check: () => boolean, ms = 4000) {
  for (const end = Date.now() + ms; !check(); await Bun.sleep(5)) if (Date.now() > end) throw new Error("timed out");
}

const quiet = (lines: string[], folder: string) => ({
  out: (l: string) => lines.push(l),
  err: (l: string) => lines.push(`err: ${l}`),
  folder,
  ask: async (q: string) => {
    lines.push(`ask: ${q}`);
    return "y";
  },
});

test("an answerer that does not talk like a core while pairing is refused in plain words, and nothing is stored", async () => {
  dir = tempDir();
  const folder = join(dir.path, "client");
  for (const said of ["this is not json", "[1,2]", "42", '{"no":"type"}']) {
    const a = answerer(['{"type":"keepalive"}', said]);
    stops.push(a.stop);
    const lines: string[] = [];
    expect(await pairCommand([a.address, "--as", "home"], quiet(lines, folder))).toBe(1);
    expect(lines.at(-1)).toBe(`err: wisp: could not pair: ${STRANGE}`);
    expect(lines.some((l) => l.startsWith("ask:"))).toBe(false);
  }
  expect(knownCores(folder)).toEqual([]);
});

test("a message type it does not know is let go by while pairing", async () => {
  dir = tempDir();
  const a = answerer(['{"type":"keepalive","at":1}', '{"type":"error","code":"forbidden","message":"not now"}']);
  stops.push(a.stop);
  expect(await pair({ keyPair: generateKeyPair(), name: "phone", client: "test", address: a.address })).toEqual({
    ok: false,
    reason: "not now",
  });
});

test("through a relay by the core's key, the key is pinned: another key is refused outright, the right one still asks", async () => {
  dir = tempDir();
  const r = relay();
  stops.push(() => r.stop());
  fake = await startFake(join(dir.path, "core"), {
    remote: { relay: r.url },
    remoteLayer: remoteLayer({ relayBackoff: { minMs: 30, maxMs: 200 } }),
  });
  const owner = await fake.client();
  await until(() => r.cores().length === 1);
  const key = (await owner.request({ type: "core_info" })).remote!.key!;
  const keyPair = generateKeyPair();
  const asked: string[] = [];
  const opts = {
    keyPair,
    name: "phone",
    client: "test",
    address: `${r.url}/c/${key}`,
    confirm: async (code: string) => {
      asked.push(code);
      return true;
    },
  };
  const wrong = await pair({ ...opts, coreKey: new Uint8Array(32).fill(7) });
  expect(wrong.ok).toBe(false);
  expect(!wrong.ok && wrong.reason).toBe(IMPOSTOR);
  expect(((await owner.request({ type: "list_devices" })) as unknown as { pending: unknown[] }).pending).toEqual([]);
  const right = pair({ ...opts, coreKey: fromHex(key)! });
  await until(() => owner.statuses.some((s) => s.type === "devices" && s.pending.length === 1));
  const waiting = owner.statuses.flatMap((s) => (s.type === "devices" ? s.pending : [])).at(-1)!;
  await owner.request({ type: "approve_device", pending: waiting.pending, name: "phone" } as never);
  expect((await right).ok).toBe(true);
  expect(asked).toEqual([waiting.code]);
});

test("wisp pair with a relay address pins the key it names, so whatever else answers there is refused before any question", async () => {
  dir = tempDir();
  const folder = join(dir.path, "client");
  const a = answerer([]);
  stops.push(a.stop);
  const lines: string[] = [];
  expect(await pairCommand([`${a.url}c/${"ab".repeat(32)}`, "--as", "home"], quiet(lines, folder))).toBe(1);
  expect(lines.at(-1)).toBe(`err: wisp: could not pair: ${IMPOSTOR}`);
  expect(lines.some((l) => l.startsWith("ask:"))).toBe(false);
  expect(knownCores(folder)).toEqual([]);
});
