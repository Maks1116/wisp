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
  after: (ws: { send(data: string | Uint8Array): void }, split: ReturnType<Handshake["split"]>) => void,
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

test("the client closes the channel on a frame that fails its authentication, and reads nothing after it", async () => {
  const url = fakeCore((ws, { send }) => {
    const bad = send.encrypt(new Uint8Array(0), new TextEncoder().encode('{"type":"a"}\n'));
    bad[0]! ^= 1;
    ws.send(bad);
    ws.send(send.encrypt(new Uint8Array(0), new TextEncoder().encode('{"type":"b"}\n')));
  });
  const d = await dial({ url, keyPair: generateKeyPair(), client: "test" });
  expect(await d.closed).toBe("a message failed its authentication");
  const seen: string[] = [];
  for await (const line of d.lines) seen.push(line);
  expect(seen).toEqual([]);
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
