import type { Server } from "bun";
import { afterEach, expect, test } from "bun:test";
import { dial } from "../src/wire/dial.ts";
import { Handshake, generateKeyPair } from "../src/wire/noise.ts";

/** A core stand-in that runs the handshake, then sends what the test asks for in place of lines. */
type Data = { hs: Handshake; split?: ReturnType<Handshake["split"]> };
let server: Server<Data> | undefined;
afterEach(() => {
  server?.stop(true);
  server = undefined;
});

function fakeCore(
  after: (ws: { send(data: string | Uint8Array): void; close(): void }, split: ReturnType<Handshake["split"]>) => void,
  payload?: Uint8Array,
  onLine?: (line: string) => void,
) {
  const key = generateKeyPair();
  server = Bun.serve<Data>({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (req, srv) => (srv.upgrade(req, { data: { hs: new Handshake("responder", key) } }) ? undefined : new Response("no", { status: 400 })),
    websocket: {
      message(ws, message) {
        const { hs, split } = ws.data;
        if (split) return onLine?.(new TextDecoder().decode(split.receive.decrypt(new Uint8Array(0), new Uint8Array(message as Buffer))).trim());
        hs.read(new Uint8Array(message as Buffer));
        if (hs.writes) ws.send(hs.write(payload));
        if (hs.done) after(ws, (ws.data.split = hs.split()));
      },
    },
  });
  return `ws://127.0.0.1:${server.port}/`;
}

const frameOf = (send: ReturnType<Handshake["split"]>["send"], message: unknown) => send.encrypt(new Uint8Array(0), new TextEncoder().encode(JSON.stringify(message) + "\n"));

/** Dials a fake core that sends `messages` once the handshake is done, and gives what got through and why it closed. */
async function through(messages: (send: ReturnType<Handshake["split"]>["send"]) => Uint8Array[], options: { coreKey?: boolean; end?: boolean } = {}) {
  let key: Uint8Array | undefined;
  const url = fakeCore((ws, { send }) => {
    for (const frame of messages(send)) ws.send(frame);
    if (options.end) setTimeout(() => ws.close(), 50);
  });
  const keyPair = generateKeyPair();
  const probe = await dial({ url, keyPair, client: "probe", pair: false });
  key = probe.coreKey;
  probe.close();
  const d = await dial({ url, keyPair, client: "test", ...(options.coreKey ? { coreKey: key } : {}) });
  const seen: string[] = [];
  const reading = (async () => {
    for await (const line of d.lines) seen.push(JSON.parse(line).type);
  })();
  const why = await d.closed;
  await reading;
  return { why, seen, d };
}

test("after a refusal the client decodes nothing more, a valid line included", async () => {
  const bad = await through((send) => {
    const broken = frameOf(send, { type: "a" });
    broken[0]! ^= 1;
    return [broken, frameOf(send, { type: "after" })];
  });
  expect(bad.why).toBe("a message failed its authentication");
  expect(bad.seen).toEqual([]);
  const mismatch = await through((send) => [frameOf(send, { type: "pending", code: "12345678", expiresAt: 1 }), frameOf(send, { type: "after" })]);
  expect(mismatch.why).toBe("the core shows another code than this device worked out");
  expect(mismatch.seen).toEqual([]);
});

test("the client refuses a second pairing nonce, and a pending with a code it never worked out", async () => {
  const n = "11".repeat(32);
  const twice = await through((send) => [frameOf(send, { type: "pair_nonce", nonce: n }), frameOf(send, { type: "pair_nonce", nonce: n })]);
  expect(twice.why).toBe("the core sent a bad pairing nonce");
  const early = await through((send) => [frameOf(send, { type: "pending", code: "", expiresAt: 1 })]);
  expect(early.why).toBe("the core shows another code than this device worked out");
});

test("without a pinned key or a ticket, a welcome before a matching pending is refused, and a pinned one is verified", async () => {
  const welcome = { type: "welcome", protocol: 1, core: "x", user: "u", modes: {}, profiles: [], local: false, home: "/", cwd: "/" };
  const bare = await through((send) => [frameOf(send, welcome)]);
  expect(bare.why).toBe("the core welcomed this device without pairing it");
  expect(bare.d.verified).toBe(false);
  const pinned = await through((send) => [frameOf(send, welcome), frameOf(send, { type: "bye" })], { coreKey: true, end: true });
  expect(pinned.seen).toEqual(["welcome", "bye"]);
  expect(pinned.d.verified).toBe(true);
});

test("the client closes the channel on a text frame", async () => {
  const url = fakeCore((ws) => ws.send("hello"));
  const d = await dial({ url, keyPair: generateKeyPair(), client: "test" });
  expect(await d.closed).toBe("the core sent text where it must send binary");
});

test("the client refuses a handshake payload from the core", async () => {
  const url = fakeCore(() => {}, new Uint8Array([1]));
  expect(await dial({ url, keyPair: generateKeyPair(), client: "test" }).catch((e: Error) => e.message)).toBe("the core sent a handshake payload");
});

test("the client sends the only hello, with the caller's protocol and a commitment when it has no ticket", async () => {
  let hello: any;
  const url = fakeCore(() => {}, undefined, (line) => (hello = JSON.parse(line)));
  const d = await dial({ url, keyPair: generateKeyPair(), client: "wisp-test", protocol: 41, name: "phone" });
  const end = Date.now() + 2000;
  while (!hello && Date.now() < end) await Bun.sleep(5);
  expect(hello).toMatchObject({ type: "hello", protocol: 41, client: "wisp-test", pair: { name: "phone", commit: expect.stringMatching(/^[0-9a-f]{64}$/) } });
  d.close();
});
