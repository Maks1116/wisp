import { afterEach, expect, test } from "bun:test";
import { toHex } from "../src/wire/bytes.ts";
import { generateKeyPair } from "../src/wire/noise.ts";
import { CONTROL_PATH, relayDeviceUrl } from "../src/wire/relay.ts";
import { rawCore, relay, socket } from "./support/relay.ts";

let r: ReturnType<typeof relay> | undefined;
const sockets: WebSocket[] = [];
afterEach(() => {
  for (const ws of sockets.splice(0)) ws.close();
  r?.stop();
  r = undefined;
});

const keep = async (p: ReturnType<typeof socket>) => {
  const s = await p;
  sockets.push(s.ws);
  return s;
};
const isOpen = (s: { ws: WebSocket }) => s.ws.readyState === WebSocket.OPEN;

async function waitFor(check: () => boolean, ms = 3000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out");
    await Bun.sleep(5);
  }
}

test("open connections and new ones a minute per source address are capped", async () => {
  r = relay({ limits: { perAddress: 3 } });
  for (let i = 0; i < 3; i++) expect(isOpen(await keep(socket(r.url + CONTROL_PATH)))).toBe(true);
  expect(isOpen(await keep(socket(r.url + CONTROL_PATH)))).toBe(false);
  r.stop();
  r = relay({ limits: { perAddressPerMinute: 4 } });
  for (let i = 0; i < 4; i++) {
    const s = await socket(r.url + CONTROL_PATH);
    expect(isOpen(s)).toBe(true);
    s.ws.close();
    await s.closed;
  }
  expect(isOpen(await keep(socket(r.url + CONTROL_PATH)))).toBe(false);
});

test("control handshakes under way at once are capped, and the late one is told why", async () => {
  r = relay({ limits: { handshakes: 2 } });
  await keep(socket(r.url + CONTROL_PATH));
  await keep(socket(r.url + CONTROL_PATH));
  const third = await keep(socket(r.url + CONTROL_PATH));
  expect(await third.closed).toEqual({ code: 4429, reason: "too many connections: wait a while" });
});

test("devices waiting for one core, and data connections joined for it, are capped", async () => {
  r = relay({ limits: { pendingPerCore: 2, dataPerCore: 3 } });
  const core = await rawCore(r.url);
  const url = relayDeviceUrl(r.url, core.keyPair.publicKey);
  const waiting = [await keep(socket(url)), await keep(socket(url))];
  expect(waiting.every(isOpen)).toBe(true);
  expect(await (await keep(socket(url))).closed).toMatchObject({ code: 4429 });
  for (let i = 0; i < 2; i++) sockets.push((await core.pickUp((await core.notice()).id)).ws);
  const third = await keep(socket(url));
  sockets.push((await core.pickUp((await core.notice()).id)).ws);
  expect(isOpen(third)).toBe(true);
  expect(await (await keep(socket(url))).closed).toMatchObject({ code: 4429 });
});

test("a device the core does not pick up in time is told so, and one that sends too much first is cut", async () => {
  r = relay({ limits: { pickupMs: 200, earlyBytes: 1000 } });
  const core = await rawCore(r.url);
  const url = relayDeviceUrl(r.url, core.keyPair.publicKey);
  const late = await keep(socket(url));
  expect(await late.closed).toEqual({ code: 4408, reason: "the core did not pick up in time" });
  const eager = await keep(socket(url));
  eager.ws.send(new Uint8Array(600));
  eager.ws.send(new Uint8Array(600));
  expect(await eager.closed).toMatchObject({ code: 4413 });
});

test("a joined pair that stays silent is closed after the idle time, both sides", async () => {
  r = relay({ limits: { idleMs: 200 } });
  const core = await rawCore(r.url);
  const dev = await keep(socket(relayDeviceUrl(r.url, core.keyPair.publicKey)));
  const data = await core.pickUp((await core.notice()).id);
  sockets.push(data.ws);
  expect(await dev.closed).toEqual({ code: 4000, reason: "idle too long" });
  expect((await data.closed).code).toBe(4000);
});

test("a core's data connections move no more than its bytes per second, and every byte arrives", async () => {
  r = relay({ limits: { bytesPerSecond: 1024 * 1024 } });
  const core = await rawCore(r.url);
  const dev = await keep(socket(relayDeviceUrl(r.url, core.keyPair.publicKey)));
  const data = await core.pickUp((await core.notice()).id);
  sockets.push(data.ws);
  const started = Date.now();
  for (let i = 0; i < 48; i++) dev.ws.send(new Uint8Array(65_000).fill(i));
  await waitFor(() => data.frames.reduce((n, f) => n + f.length, 0) === 48 * 65_000, 10_000);
  // About 3 MiB at 1 MiB/s with one second of burst: at least about two seconds.
  expect(Date.now() - started).toBeGreaterThan(1500);
  expect(data.frames.map((f) => f[0])).toEqual(Array.from({ length: 48 }, (_, i) => i));
}, 15_000);

test("with an allow list, other cores are refused", async () => {
  const allowed = generateKeyPair();
  r = relay({ allow: new Set([toHex(allowed.publicKey)]) });
  const other = await rawCore(r.url);
  expect(await other.closed).toEqual({ code: 4403, reason: "this relay serves other cores only" });
  const ok = await rawCore(r.url, allowed);
  sockets.push(ok.ws);
  await waitFor(() => r!.cores().length === 1);
});

test("a frame larger than the channel's largest message closes the connection", async () => {
  r = relay();
  const core = await rawCore(r.url);
  const dev = await keep(socket(relayDeviceUrl(r.url, core.keyPair.publicKey)));
  const data = await core.pickUp((await core.notice()).id);
  sockets.push(data.ws);
  dev.ws.send(new Uint8Array(65_535));
  await waitFor(() => data.frames.length === 1);
  dev.ws.send(new Uint8Array(65_536));
  expect((await dev.closed).code).toBe(1009);
  expect(await data.closed).toEqual({ code: 1000, reason: "the other side closed" });
});
