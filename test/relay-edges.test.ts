import { afterEach, expect, test } from "bun:test";
import { type CoreState, controlChannels, type Sock } from "../src/relay/control.ts";
import { limitsProblem, RELAY_LIMITS } from "../src/relay/limits.ts";
import { Bucket } from "../src/relay/pipe.ts";
import { generateKeyPair } from "../src/wire/noise.ts";
import { CONTROL_PATH, DATA_PATH, relayDeviceUrl } from "../src/wire/relay.ts";
import { Refusals } from "../src/wire/text.ts";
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
const from = (ip: string) => ({ "X-Forwarded-For": `203.0.113.200, ${ip}` });

/** A request written by hand, headers and all, giving the status line and the headers. */
async function raw(port: number, lines: string[]) {
  let text = "";
  await new Promise<void>((done) => {
    void Bun.connect({
      hostname: "127.0.0.1",
      port,
      socket: {
        open: (s) => void s.write([...lines, "Host: 127.0.0.1", "Connection: close", "", ""].join("\r\n")),
        data: (_, chunk) => {
          text += chunk.toString();
        },
        close: () => done(),
        error: () => done(),
      },
    });
  });
  return text.toLowerCase();
}

test("a core's data connections are not charged to its address, and with --trust-proxy devices count by the forwarded one", async () => {
  r = relay({ trustProxy: true, limits: { perAddressPerMinute: 3, pickupMs: 5000 } });
  const core = await rawCore(r.url);
  const url = relayDeviceUrl(r.url, core.keyPair.publicKey);
  for (let i = 0; i < 6; i++) {
    const dev = await keep(socket(url, from(`198.51.100.${i}`)));
    const notice = await core.notice();
    expect(notice.address).toBe(`198.51.100.${i}`);
    sockets.push((await core.pickUp(notice.id)).ws);
    expect(isOpen(dev)).toBe(true);
  }
  // The core's address spent one of its three on the control socket, none on the six data sockets.
  for (let i = 0; i < 2; i++) expect(isOpen(await keep(socket(r.url + CONTROL_PATH)))).toBe(true);
  expect(isOpen(await keep(socket(r.url + CONTROL_PATH)))).toBe(false);
});

test("without --trust-proxy a forwarded address is ignored, and with it a malformed one falls back", async () => {
  r = relay();
  let core = await rawCore(r.url);
  await keep(socket(relayDeviceUrl(r.url, core.keyPair.publicKey), from("198.51.100.1")));
  expect((await core.notice()).address).toBe("127.0.0.1");
  r.stop();
  r = relay({ trustProxy: true });
  core = await rawCore(r.url);
  await keep(socket(relayDeviceUrl(r.url, core.keyPair.publicKey), { "X-Forwarded-For": "not an address\n" }));
  expect((await core.notice()).address).toBe("127.0.0.1");
});

test("a burst of upgrades cannot overshoot the waiting and handshake caps", async () => {
  r = relay({ limits: { pendingPerCore: 3, handshakes: 2 } });
  const core = await rawCore(r.url);
  const url = relayDeviceUrl(r.url, core.keyPair.publicKey);
  const devices = await Promise.all(Array.from({ length: 10 }, () => keep(socket(url))));
  await Bun.sleep(100);
  expect(devices.filter(isOpen)).toHaveLength(3);
  const controls = await Promise.all(Array.from({ length: 6 }, () => keep(socket(r!.url + CONTROL_PATH))));
  await Bun.sleep(100);
  expect(controls.filter(isOpen)).toHaveLength(2);
});

test("a core that connected and left gets the same answer as a key never seen, and its waiting devices are told", async () => {
  r = relay({ limits: { pickupMs: 5000 } });
  const core = await rawCore(r.url);
  const url = relayDeviceUrl(r.url, core.keyPair.publicKey);
  const waiting = await keep(socket(url));
  await core.notice();
  core.ws.close();
  expect(await waiting.closed).toEqual({ code: 4404, reason: "the core is not connected" });
  const afterLeaving = await keep(socket(url));
  const neverSeen = await keep(socket(relayDeviceUrl(r.url, generateKeyPair().publicKey)));
  expect(await afterLeaving.closed).toEqual(await neverSeen.closed);
});

test("a device waiting when a newer control connection takes over is announced again to the new one", async () => {
  r = relay({ limits: { pickupMs: 5000 } });
  const first = await rawCore(r.url);
  const dev = await keep(socket(relayDeviceUrl(r.url, first.keyPair.publicKey)));
  const { id } = await first.notice();
  const second = await rawCore(r.url, first.keyPair);
  expect((await first.closed).code).toBe(4409);
  expect((await second.notice()).id).toBe(id);
  const data = await second.pickUp(id);
  sockets.push(second.ws, data.ws);
  dev.ws.send(new Uint8Array([7]));
  await Bun.sleep(50);
  expect(data.frames.map((f) => [...f])).toEqual([[7]]);
});

test("a data id that is unknown, already used or past its pickup time is refused", async () => {
  r = relay({ limits: { pickupMs: 150 } });
  const core = await rawCore(r.url);
  sockets.push(core.ws);
  const url = relayDeviceUrl(r.url, core.keyPair.publicKey);
  expect(await (await keep(socket(r.url + DATA_PATH + "0".repeat(32)))).closed).toMatchObject({ code: 4408 });
  await keep(socket(url));
  const { id } = await core.notice();
  sockets.push((await core.pickUp(id)).ws);
  expect(await (await keep(core.pickUp(id))).closed).toMatchObject({ code: 4408 });
  const late = await keep(socket(url));
  const { id: lateId } = await core.notice();
  expect((await late.closed).code).toBe(4408);
  expect(await (await keep(core.pickUp(lateId))).closed).toMatchObject({ code: 4408 });
});

test("cores connecting and leaving reach the log through the per-address limit", async () => {
  r = relay();
  const key = generateKeyPair();
  for (let i = 0; i < 4; i++) {
    const c = await rawCore(r.url, key);
    c.ws.close();
    await c.closed;
  }
  await Bun.sleep(50);
  const lines = r.notes.filter((n) => n.includes("connected from") || n.includes("left:") || n.includes("not logged"));
  expect(lines.filter((n) => n.includes("connected from"))).toHaveLength(3);
  expect(lines.filter((n) => n.includes("left:"))).toHaveLength(2);
  expect(lines.at(-1)).toBe("remote: more refusals from 127.0.0.1 this minute are not logged");
});

test("every answer that is not a WebSocket carries the security headers, refusals included", async () => {
  r = relay({ limits: { perAddressPerMinute: 1 } });
  const upgrade = (path: string, key = true) => [
    `GET ${path} HTTP/1.1`,
    "Upgrade: websocket",
    "Sec-WebSocket-Version: 13",
    ...(key ? ["Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ=="] : []),
  ];
  const answers = {
    failed: await raw(r.port, upgrade(CONTROL_PATH, false)),
    tooMany: await raw(r.port, upgrade(CONTROL_PATH)),
    needsSocket: await raw(r.port, [`GET ${CONTROL_PATH} HTTP/1.1`]),
    missing: await raw(r.port, ["GET /nothing HTTP/1.1"]),
    health: await raw(r.port, ["GET /health HTTP/1.1"]),
  };
  expect(answers.failed).toStartWith("http/1.1 400");
  expect(answers.tooMany).toStartWith("http/1.1 429");
  expect(answers.needsSocket).toStartWith("http/1.1 426");
  expect(answers.missing).toStartWith("http/1.1 404");
  for (const text of Object.values(answers)) {
    expect(text).toContain("content-security-policy: default-src 'none'");
    expect(text).toContain("x-content-type-options: nosniff");
    expect(text).toContain("x-frame-options: deny");
    expect(text).toContain("referrer-policy: no-referrer");
  }
});

test("a notice Bun refuses to send cuts the control socket, and limits that cannot work together are refused", () => {
  let cut = false;
  const cores = new Map<string, CoreState>();
  const control = controlChannels({
    key: generateKeyPair(),
    limits: RELAY_LIMITS,
    cores,
    coreOf: () => cores.get("k")!,
    refusals: new Refusals(() => {}),
    shut: () => {},
    shaken: () => {},
  });
  const full = {
    data: { address: "192.0.2.1", core: "k".repeat(64), send: { encrypt: () => new Uint8Array(1) } },
    send: () => 0,
    terminate: () => (cut = true),
  } as unknown as Sock;
  const device = { data: { id: "1".repeat(32), address: "192.0.2.2" } } as unknown as Sock;
  cores.set("k", { control: full, pending: new Map(), reserved: 0, data: 0, bucket: new Bucket(0) });
  control.notify(full, device);
  expect(cut).toBe(true);
  expect(limitsProblem(RELAY_LIMITS)).toBeUndefined();
  expect(limitsProblem({ ...RELAY_LIMITS, highWater: 64 * 1024 * 1024 })).toContain("highWater");
  expect(() => relay({ limits: { highWater: 64 * 1024 * 1024 } })).toThrow("highWater");
  const cli = Bun.spawnSync(["bun", "src/main.ts", "relay", "--limit", "highWater=67108864"], { stderr: "pipe" });
  expect(cli.exitCode).toBe(2);
  expect(cli.stderr.toString()).toContain("highWater must stay under");
});
