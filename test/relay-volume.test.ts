import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { MAX_BUFFERED } from "../src/core/peer.ts";
import { remoteLayer } from "../src/core/remote.ts";
import type { Event, RequestBody } from "../src/protocol.ts";
import { fromHex } from "../src/wire/bytes.ts";
import { relayDeviceUrl } from "../src/wire/relay.ts";
import { type FakeCore, startFake, tempDir, type Watched } from "./support/harness.ts";
import { relay } from "./support/relay.ts";
import { type Device, device } from "./support/remote.ts";
import { throttle } from "./support/throttle.ts";

// No `expect(...).rejects` on a pending promise here: in one process it loses frames (kb/remote-tests.md).
let dir: ReturnType<typeof tempDir>;
let fake: FakeCore | undefined;
let r: ReturnType<typeof relay> | undefined;
let slow: Awaited<ReturnType<typeof throttle>> | undefined;
const open: Device[] = [];

afterEach(async () => {
  for (const d of open.splice(0)) d.close();
  await fake?.core.stop();
  fake = undefined;
  slow?.stop();
  slow = undefined;
  r?.stop();
  r = undefined;
  dir[Symbol.dispose]();
});

const ask = (c: Watched | Device, body: RequestBody) => c.request(body) as Promise<any>;

async function until(check: () => boolean, ms = 10_000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out");
    await Bun.sleep(10);
  }
}

/** A relay and a core on it. With `coreSlow` the core reaches the relay through a slow link. */
async function setup(coreSlow = false) {
  dir = tempDir();
  r = relay();
  if (coreSlow) slow = await throttle({ hostname: "127.0.0.1", port: r.port }, 96 * 1024);
  const via = slow ? slow.url.replace(/\/$/, "") : r.url;
  fake = await startFake(join(dir.path, "core"), {
    remote: { relay: via },
    remoteLayer: remoteLayer({ relayBackoff: { minMs: 30, maxMs: 200 } }),
  });
  const owner = await fake.client();
  await until(() => r!.cores().length === 1);
  const coreKey = fromHex((await ask(owner, { type: "core_info" })).remote.key)!;
  return { owner, coreKey };
}

async function pair(owner: Watched, url?: string) {
  const { ticket } = await ask(owner, { type: "create_ticket" });
  const d = await device({ ticket, name: "phone", ...(url ? { url } : {}) });
  open.push(d);
  await d.next((m) => m.type === "welcome");
  return d;
}

test("a log three times the buffer reaches a device on a slow link through the relay, whole and in order", async () => {
  const { owner, coreKey } = await setup();
  const { session } = await ask(owner, { type: "create_session", cwd: dir.path });
  await ask(owner, { type: "attach", session: session.id, from: 0 });
  const text = "x".repeat(3_500_000);
  const prompts = Math.ceil((3 * MAX_BUFFERED) / text.length);
  for (let i = 0; i < prompts; i++) {
    await ask(owner, { type: "prompt", session: session.id, text: `hello ${i} ${text}` });
    await until(() => owner.events().filter((e) => e.type === "turn_ended").length > i);
  }
  slow = await throttle({ hostname: "127.0.0.1", port: r!.port }, 96 * 1024);
  const phone = await pair(owner, relayDeviceUrl(slow.url.replace(/\/$/, ""), coreKey));
  await ask(phone, { type: "attach", session: session.id, from: 0 });
  expect(phone.events().length).toBe(owner.events().length);
  const seqs = phone.events().map((e) => e.seq);
  expect(seqs).toEqual(seqs.map((_, i) => i));
  expect(r!.notes.some((n) => n.includes("more than the relay can hold"))).toBe(false);
}, 60_000);

test("pictures a device sends to a core on a slow link through the relay arrive intact, and come back intact", async () => {
  const { owner } = await setup(true);
  const phone = await pair(owner);
  const { session } = await ask(phone, { type: "create_session", cwd: dir.path });
  await ask(phone, { type: "attach", session: session.id, from: 0 });
  const pictures = [2_600_000, 2_500_000, 2_400_000].map((size, seed) => {
    const b = Buffer.alloc(size);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b);
    for (let at = 8; at + 4 <= size; at += 4) b.writeUInt32BE((at * 2654435761 + seed) >>> 0, at);
    return b;
  });
  await Promise.all(
    pictures.map((p, i) =>
      ask(phone, {
        type: "prompt",
        session: session.id,
        text: `hello p${i}`,
        images: [{ mime: "image/png", data: p.toString("base64") }],
      }),
    ),
  );
  const prompts = () => phone.events().filter((e): e is Extract<Event, { type: "prompt" }> => e.type === "prompt");
  await until(() => prompts().length === pictures.length, 30_000);
  const back = await Promise.all(
    prompts().map((e) => ask(phone, { type: "read_image", session: session.id, path: e.images![0]!.path })),
  );
  back.forEach((b, i) => {
    expect(Buffer.from(b.data, "base64").equals(pictures[i]!)).toBe(true);
  });
}, 60_000);

test("when the relay restarts, the core reconnects by itself and a device picks up where it was", async () => {
  const { owner, coreKey } = await setup();
  const phone = await pair(owner);
  const { session } = await ask(phone, { type: "create_session", cwd: dir.path });
  await ask(phone, { type: "attach", session: session.id, from: 0 });
  const seen = phone.events().length;
  const { port, dir: relayDir } = r!;
  r!.stop();
  await phone.closed;
  await ask(owner, { type: "prompt", session: session.id, text: "hello while away" });
  r = relay({ port }, relayDir);
  await until(() => r!.cores().length === 1);
  const back = await device({ url: relayDeviceUrl(r.url, coreKey), coreKey, pair: false }, phone.keyPair);
  open.push(back);
  await back.next((m) => m.type === "welcome");
  await ask(back, { type: "attach", session: session.id, from: seen });
  await back.next((m) => m.type === "event" && m.event.type === "prompt" && m.event.text === "hello while away");
  expect(back.events()[0]!.seq).toBe(seen);
}, 30_000);
