import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { relayLink } from "../src/core/relay-link.ts";
import { remoteLayer } from "../src/core/remote.ts";
import type { RequestBody } from "../src/protocol.ts";
import { generateKeyPair } from "../src/wire/noise.ts";
import { RELAY_CLOSE } from "../src/wire/relay.ts";
import { type FakeCore, startFake, tempDir, type Watched } from "./support/harness.ts";
import { rawCore, relay } from "./support/relay.ts";
import { type Device, device } from "./support/remote.ts";

// No `expect(...).rejects` on a pending promise here: in one process it loses frames (kb/remote-tests.md).
let r: ReturnType<typeof relay> | undefined;
let dir: ReturnType<typeof tempDir> | undefined;
let fake: FakeCore | undefined;
const stops: (() => void)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) stop();
  await fake?.core.stop();
  fake = undefined;
  r?.stop();
  r = undefined;
  dir?.[Symbol.dispose]();
  dir = undefined;
});

const ask = (c: Watched | Device, body: RequestBody) => c.request(body) as Promise<any>;

async function until(check: () => boolean, ms = 5000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out");
    await Bun.sleep(5);
  }
}

/** A server that takes WebSocket upgrades and does `then` with each, noting when they came. */
function fakeRelay(then: (ws: import("bun").ServerWebSocket<unknown>) => void) {
  const times: number[] = [];
  const server = Bun.serve<unknown>({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (req, srv) => (srv.upgrade(req, { data: {} }) ? undefined : new Response("no", { status: 400 })),
    websocket: {
      open(ws) {
        times.push(Date.now());
        then(ws);
      },
      message() {},
    },
  });
  stops.push(() => server.stop(true));
  return { url: `ws://127.0.0.1:${server.port}`, times };
}

test("the relay pings each core and cuts one that stays silent", async () => {
  r = relay({ limits: { keepaliveMs: 60, silenceMs: 200 } });
  const core = await rawCore(r.url);
  expect(await core.message()).toEqual({ type: "ping" });
  const at = Date.now();
  expect((await core.closed).code).toBe(1006);
  expect(Date.now() - at).toBeLessThan(1000);
  await until(() => r!.notes.some((n) => /silent for \d+ s/.test(n)));
  expect(r.cores()).toEqual([]);
});

test("a core keeps its link up with pings, and drops and redials a relay that went silent", async () => {
  // The relay pings every 10 s here: to a core that wants one every 200 ms, it seems silent.
  r = relay({ limits: { keepaliveMs: 10_000, silenceMs: 25_000 } });
  const notes: string[] = [];
  const timing = { keepaliveMs: 50, silenceMs: 200, connectMs: 1000 };
  const link = relayLink({
    url: r.url,
    key: generateKeyPair(),
    note: (n) => notes.push(n),
    open: () => undefined,
    backoff: { minMs: 20, maxMs: 50 },
    timing,
  });
  stops.push(() => link.stop());
  await until(() => notes.some((n) => n.includes("the relay went silent")));
  await until(() => link.connected());
  expect(notes.filter((n) => n.startsWith("relay: connected")).length).toBeGreaterThanOrEqual(2);
  // With the relay pinging faster than the core's limit, the link stays up.
  r.stop();
  r = relay({ limits: { keepaliveMs: 50, silenceMs: 1000 } });
  const steady: string[] = [];
  const kept = relayLink({
    url: r.url,
    key: generateKeyPair(),
    note: (n) => steady.push(n),
    open: () => undefined,
    timing,
  });
  stops.push(() => kept.stop());
  await until(() => kept.connected());
  await Bun.sleep(600);
  expect(kept.connected()).toBe(true);
  expect(steady.filter((n) => n.startsWith("relay: lost"))).toEqual([]);
});

test("a relay that takes the socket but never finishes the handshake is cut at the deadline and tried again", async () => {
  const mute = fakeRelay(() => {});
  const link = relayLink({
    url: mute.url,
    key: generateKeyPair(),
    note: () => {},
    open: () => undefined,
    backoff: { minMs: 20, maxMs: 40 },
    timing: { keepaliveMs: 50, silenceMs: 200, connectMs: 150 },
  });
  stops.push(() => link.stop());
  await until(() => mute.times.length >= 3);
  expect(mute.times[1]! - mute.times[0]!).toBeGreaterThanOrEqual(150);
  expect(link.problem()).toBe("the relay did not answer in time");
});

test("after 4403 or 4409 the core waits the longest backoff, after other closes the shortest", async () => {
  for (const [close, slow] of [
    [RELAY_CLOSE.notAllowed, true],
    [RELAY_CLOSE.replaced, true],
    [{ code: 1011, reason: "hiccup" }, false],
  ] as const) {
    const refusing = fakeRelay((ws) => ws.close(close.code, close.reason));
    const link = relayLink({
      url: refusing.url,
      key: generateKeyPair(),
      note: () => {},
      open: () => undefined,
      backoff: { minMs: 20, maxMs: 400 },
    });
    await until(() => refusing.times.length >= 2);
    link.stop();
    const gap = refusing.times[1]! - refusing.times[0]!;
    if (slow) expect(gap).toBeGreaterThanOrEqual(300);
    else expect(gap).toBeLessThan(200);
    expect(link.problem()).toBe(close.reason);
  }
});

test("a device channel that pings stays up, and the core cuts one gone silent", async () => {
  dir = tempDir();
  fake = await startFake(join(dir.path, "core"), {
    remote: { listen: "127.0.0.1:0" },
    remoteLayer: remoteLayer({ silenceMs: 300 }),
  });
  const owner = await fake.client();
  const url = `ws://${(await ask(owner, { type: "core_info" })).remote.address}/`;
  const pinging = await device({
    ticket: (await ask(owner, { type: "create_ticket" })).ticket,
    name: "a",
    url,
    keepaliveMs: 50,
  });
  const quiet = await device({
    ticket: (await ask(owner, { type: "create_ticket" })).ticket,
    name: "b",
    url,
    keepaliveMs: 60_000,
  });
  stops.push(
    () => pinging.close(),
    () => quiet.close(),
  );
  await quiet.closed;
  expect(fake.notes.some((n) => /cut 127\.0\.0\.1: silent for \d+ s/.test(n))).toBe(true);
  await Bun.sleep(200);
  expect(await ask(pinging, { type: "list_sessions" })).toMatchObject({ type: "sessions" });
  expect(pinging.seen.some((m) => (m.type as string) === "pong")).toBe(false);
});

test("the address a relay gives is taken only when it is an IP address, never cut or reshaped", async () => {
  const { Handshake } = await import("../src/wire/noise.ts");
  const { RELAY_PROLOGUE } = await import("../src/wire/relay.ts");
  const relayKey = generateKeyPair();
  const sent = ["2001:db8:1:2:3:4:5:6", "203.0.113.9", `x${"1".repeat(60)}`, "a\nb"];
  const server = Bun.serve<{ hs?: InstanceType<typeof Handshake> }>({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (req, srv) =>
      srv.upgrade(req, {
        data:
          new URL(req.url).pathname === "/core"
            ? { hs: new Handshake("responder", relayKey, { prologue: RELAY_PROLOGUE }) }
            : {},
      })
        ? undefined
        : new Response("no"),
    websocket: {
      message(ws, message) {
        const hs = ws.data.hs;
        if (!hs || hs.done) return;
        hs.read(new Uint8Array(message as Buffer));
        if (hs.writes) return void ws.send(hs.write());
        const { send } = hs.split();
        sent.forEach((address, i) => {
          const device = JSON.stringify({ type: "device", id: String(i).repeat(32), address });
          ws.send(send.encrypt(new Uint8Array(0), new TextEncoder().encode(device)));
        });
      },
    },
  });
  stops.push(() => server.stop(true));
  const seen: string[] = [];
  const link = relayLink({
    url: `ws://127.0.0.1:${server.port}`,
    key: generateKeyPair(),
    note: () => {},
    open: (_, address) => {
      seen.push(address);
      return undefined;
    },
  });
  stops.push(() => link.stop());
  await until(() => seen.length === 4);
  expect(seen.sort()).toEqual(["relay:2001:db8:1:2:3:4:5:6", "relay:203.0.113.9", "relay:unknown", "relay:unknown"]);
});
