import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { MAX_BUFFERED } from "../src/core/peer.ts";
import { remoteLayer } from "../src/core/remote.ts";
import type { Event, RequestBody } from "../src/protocol.ts";
import { type FakeCore, startFake, tempDir } from "./support/harness.ts";
import { type Device, device } from "./support/remote.ts";
import { throttle } from "./support/throttle.ts";

let dir: ReturnType<typeof tempDir>;
let fake: FakeCore | undefined;
const open: Device[] = [];
let relay: Awaited<ReturnType<typeof throttle>> | undefined;

afterEach(async () => {
  for (const d of open.splice(0)) d.close();
  relay?.stop();
  relay = undefined;
  await fake?.core.stop();
  fake = undefined;
  dir[Symbol.dispose]();
});

/** A picture of `size` bytes that passes the type check, its tail numbered so any loss or reorder shows. */
function picture(size: number, seed: number): Buffer {
  const b = Buffer.alloc(size);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b);
  for (let at = 8; at + 4 <= size; at += 4) b.writeUInt32BE((at * 2654435761 + seed) >>> 0, at);
  return b;
}

test("many MiB each way in a burst arrive whole and in order, or the device is told it fell behind", async () => {
  dir = tempDir();
  fake = await startFake(join(dir.path, "core"), { remote: { listen: "127.0.0.1:0" }, remoteLayer: remoteLayer() });
  const owner = await fake.client();
  const { ticket } = (await owner.request({ type: "create_ticket" })) as unknown as { ticket: string };
  const phone = await device({ ticket, name: "phone" });
  open.push(phone);
  await phone.next((m) => m.type === "welcome");
  const ask = (body: RequestBody) => phone.request(body) as Promise<any>;
  const { session } = await ask({ type: "create_session", cwd: dir.path });
  await ask({ type: "attach", session: session.id, from: 0 });
  const sizes = [2_600_000, 2_550_000, 2_500_000, 2_450_000, 2_400_000];
  const pictures = sizes.map((size, i) => picture(size, i));
  // Upstream: five prompts of about 3.3 MiB each are sent at once, without waiting for replies.
  await Promise.all(
    pictures.map((p, i) =>
      ask({
        type: "prompt",
        session: session.id,
        text: `p${i}`,
        images: [{ mime: "image/png", data: p.toString("base64") }],
      }),
    ),
  );
  // The first prompt starts a turn that does not end, so the other four wait behind it, queued.
  const until = Date.now() + 10_000;
  const prompts = () =>
    phone
      .events()
      .filter(
        (e): e is Extract<Event, { type: "prompt" | "prompt_queued" }> =>
          e.type === "prompt" || e.type === "prompt_queued",
      );
  while (prompts().length < pictures.length) {
    if (Date.now() > until) throw new Error(`only ${prompts().length} of ${pictures.length} prompts arrived`);
    await Bun.sleep(10);
  }
  expect(prompts().map((e) => e.text)).toEqual(pictures.map((_, i) => `p${i}`));
  const paths = prompts().map((e) => e.images![0]!.path);
  // Downstream: all five pictures asked back at once, about 16 MiB of replies queued in one go.
  const back = await Promise.all(
    paths.map((path) =>
      ask({ type: "read_image", session: session.id, path }).then((r) => Buffer.from(r.data, "base64")),
    ),
  );
  expect(back.length).toBe(pictures.length);
  back.forEach((b, i) => {
    expect(b.equals(pictures[i]!)).toBe(true);
  });
}, 30_000);

/** A core with one session whose log is about three times `MAX_BUFFERED`, and a ticket. */
async function bigSession(stallMs?: number) {
  dir = tempDir();
  fake = await startFake(join(dir.path, "core"), {
    remote: { listen: "127.0.0.1:0" },
    remoteLayer: remoteLayer(stallMs ? { stallMs } : {}),
  });
  const owner = await fake.client();
  const address = (await owner.request({ type: "core_info" })).remote!.address!;
  const { session } = await owner.request({ type: "create_session", cwd: dir.path });
  const text = "x".repeat(3_500_000);
  const prompts = Math.ceil((3 * MAX_BUFFERED) / text.length);
  await owner.request({ type: "attach", session: session.id, from: 0 });
  const ended = () => owner.events().filter((e) => e.type === "turn_ended").length;
  for (let i = 0; i < prompts; i++) {
    await owner.request({ type: "prompt", session: session.id, text: `hello ${i} ${text}` });
    while (ended() <= i) await Bun.sleep(5);
  }
  const { ticket } = (await owner.request({ type: "create_ticket" })) as unknown as { ticket: string };
  const [hostname, port] = [
    address.slice(0, address.lastIndexOf(":")),
    Number(address.slice(address.lastIndexOf(":") + 1)),
  ];
  return { owner, session: session.id, ticket, hostname, port, stored: owner.events().length };
}

test("a log three times the buffer replays whole and in order to a slow reader, then live events follow", async () => {
  const big = await bigSession();
  relay = await throttle(big, 96 * 1024);
  const phone = await device({ ticket: big.ticket, name: "phone", url: relay.url });
  open.push(phone);
  await phone.next((m) => m.type === "welcome");
  await phone.request({ type: "attach", session: big.session, from: 0 });
  expect(phone.events().length).toBe(big.stored);
  await big.owner.request({ type: "prompt", session: big.session, text: "hello after" });
  await phone.next((m) => m.type === "event" && m.event.type === "prompt" && m.event.text === "hello after", 10_000);
  const seqs = phone.events().map((e) => e.seq);
  expect(seqs).toEqual(seqs.map((_, i) => i));
  expect(fake!.notes.some((n) => n.startsWith("client dropped"))).toBe(false);
}, 60_000);

test("a reader that takes nothing at all is dropped after the stall deadline", async () => {
  const big = await bigSession(400);
  relay = await throttle(big, 96 * 1024);
  const phone = await device({ ticket: big.ticket, name: "phone", url: relay.url });
  open.push(phone);
  await phone.next((m) => m.type === "welcome");
  relay.rate(0);
  void phone.request({ type: "attach", session: big.session, from: 0 }).catch(() => undefined);
  const end = Date.now() + 10_000;
  while (!fake!.notes.some((n) => /client dropped: it took none of \d+ queued bytes/.test(n)) && Date.now() < end)
    await Bun.sleep(20);
  expect(fake!.notes.some((n) => /client dropped: it took none of \d+ queued bytes in 400 ms/.test(n))).toBe(true);
}, 60_000);
