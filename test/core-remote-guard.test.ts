import { afterEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type RemoteLimits, remoteLayer } from "../src/core/remote.ts";
import { PROTOCOL, type RequestBody } from "../src/protocol.ts";
import { toHex } from "../src/wire/bytes.ts";
import { type FakeCore, startFake, tempDir, type Watched } from "./support/harness.ts";
import { type Device, device, rawChannel } from "./support/remote.ts";

let dir: ReturnType<typeof tempDir>;
let fake: FakeCore | undefined;
let url = "";
const open: Device[] = [];

afterEach(async () => {
  for (const d of open.splice(0)) d.close();
  await fake?.core.stop();
  fake = undefined;
  dir[Symbol.dispose]();
});

async function setup(limits: Partial<RemoteLimits> = {}, before?: (data: string) => void) {
  dir = tempDir();
  const root = join(dir.path, "core");
  if (before) {
    mkdirSync(join(root, "data"), { recursive: true, mode: 0o700 });
    before(join(root, "data"));
  }
  fake = await startFake(root, {
    remote: { listen: "127.0.0.1:0" },
    remoteLayer: remoteLayer({ handshakeMs: 400, ...limits }),
  });
  const owner = await fake.client();
  const info = await owner.request({ type: "core_info" });
  url = info.remote!.address ? `ws://${info.remote!.address}/` : "";
  return { owner, info };
}

const ask = (c: Watched | Device, body: RequestBody) => c.request(body) as Promise<any>;

test("a channel that never says hello is cut at the deadline, one that says something else is refused at once", async () => {
  await setup({ handshakeMs: 2000 });
  const silentAt = Date.now();
  const silent = await rawChannel(url);
  await silent.handshake();
  expect((await silent.done).code).toBe(1006);
  expect(Date.now() - silentAt).toBeGreaterThanOrEqual(1900);
  for (const first of [
    "not json\n",
    '{"type":"list_sessions","id":1}\n',
    `{"type":"hello","protocol":${PROTOCOL}}\n`,
  ]) {
    const c = await rawChannel(url);
    const chan = c.lines(await c.handshake());
    const at = Date.now();
    c.ws.send(chan.sendRaw(first));
    expect(await chan.next()).toMatchObject({ type: "error", code: "bad_request", message: "say hello first" });
    await c.done;
    expect(Date.now() - at).toBeLessThan(1000);
  }
  for (const [bytes, line] of [
    [20_000, false],
    [12_000, true],
  ] as const) {
    const long = await rawChannel(url);
    const chan = long.lines(await long.handshake());
    const at = Date.now();
    long.ws.send(chan.sendRaw(" ".repeat(bytes) + (line ? "\n" : "")));
    await long.done;
    expect(Date.now() - at).toBeLessThan(1000);
  }
});

test("a remote hello in another protocol is refused and closed", async () => {
  await setup();
  const c = await rawChannel(url);
  const chan = c.lines(await c.handshake());
  chan.send({ type: "hello", protocol: PROTOCOL + 1, client: "old" });
  expect(await chan.next()).toMatchObject({ type: "error", code: "unsupported" });
  await c.done;
});

test("text from a stranger reaches the log on one short line, and refusals per address are capped", async () => {
  const { owner } = await setup({ perAddress: 100 });
  const { ticket } = await ask(owner, { type: "create_ticket" });
  const phone = await device({ ticket, name: "phone\nremote: forged line\u001b[2J" });
  open.push(phone);
  await phone.next((m) => m.type === "welcome");
  const stored = (await ask(owner, { type: "list_devices" })).devices[0].name;
  expect(stored).toBe("phoneremote: forged line[2J");
  for (let i = 0; i < 9; i++) {
    const c = await rawChannel(url);
    const chan = c.lines(await c.handshake());
    chan.send({
      type: "hello",
      protocol: PROTOCOL,
      client: "x\ny",
      pair: { name: "z", ticket: { id: toHex(new Uint8Array(8)), secret: "00" } },
    });
    await c.done;
  }
  for (const n of fake!.notes) expect(n).not.toMatch(/[\n\r\u001b]/);
  // Each stranger costs two of the five lines a minute: its refusal, then the drop when it closes.
  const strangers = fake!.notes.slice(fake!.notes.findIndex((n) => n.includes("a ticket that is not valid")));
  expect(strangers).toEqual([
    "remote: refused 127.0.0.1: a ticket that is not valid",
    "client dropped: it closed the channel",
    "remote: refused 127.0.0.1: a ticket that is not valid",
    "client dropped: it closed the channel",
    "remote: refused 127.0.0.1: a ticket that is not valid",
    "remote: more refusals from 127.0.0.1 this minute are not logged",
  ]);
});

test("devices waiting for approval, and their drops, share the per-address log limit, while known devices are always logged", async () => {
  const { owner } = await setup({ perAddress: 100, pending: 100, pendingPerAddress: 100 });
  const { ticket } = await ask(owner, { type: "create_ticket" });
  const phone = await device({ ticket, name: "phone" });
  await phone.next((m) => m.type === "welcome");
  const from = fake!.notes.length;
  const waiting: Device[] = [];
  for (let i = 0; i < 8; i++) {
    const d = await device({ url, name: `w${i}` });
    await d.next((m) => m.type === "pending");
    waiting.push(d);
  }
  for (const d of waiting) d.close();
  await Promise.all(waiting.map((d) => d.closed));
  phone.close();
  await phone.closed;
  // The phone, a known device, closes last: its drop is always logged, so it marks the end.
  const deadline = Date.now() + 3000;
  while (!fake!.notes.slice(from).some((n) => n.startsWith("client dropped")) && Date.now() < deadline)
    await Bun.sleep(10);
  await Bun.sleep(50);
  const lines = fake!.notes.slice(from);
  expect(lines.filter((n) => n.includes("waits for approval"))).toHaveLength(5);
  // The eight strangers' drops came after their address had used its five lines, so none is logged.
  expect(lines.slice(5)).toEqual([
    "remote: more refusals from 127.0.0.1 this minute are not logged",
    "client dropped: it closed the channel",
  ]);
});

test("sixteen handshakes at once, then the next is closed", async () => {
  await setup({ handshakeMs: 2000, perAddress: 100 });
  const waiting = await Promise.all(Array.from({ length: 16 }, () => rawChannel(url)));
  const extra = await rawChannel(url);
  expect(await extra.done).toMatchObject({ code: 1013 });
  for (const w of waiting) w.ws.close();
});

test("120 connections a minute in all, whatever the address", async () => {
  await setup({ perAddress: 1000, handshakes: 1000 });
  for (let i = 0; i < 120; i++) (await rawChannel(url)).ws.close();
  await expect(rawChannel(url)).rejects.toThrow();
});

test("eight devices wait in all", async () => {
  await setup({ pendingPerAddress: 100 });
  for (let i = 0; i < 8; i++) {
    const d = await device({ url, name: `d${i}` });
    open.push(d);
    await d.next((m) => m.type === "pending");
  }
  const ninth = await device({ url, name: "ninth" });
  open.push(ninth);
  await expect(ninth.next((m) => m.type === "error")).resolves.toMatchObject({ code: "forbidden" });
});

test("with the listener off the core makes no key, and bad files keep it off without stopping the core", async () => {
  dir = tempDir();
  fake = await startFake(join(dir.path, "core"), { remoteLayer: remoteLayer() });
  const owner = await fake.client();
  expect(existsSync(join(fake.data, "core-key.json"))).toBe(false);
  expect(await ask(owner, { type: "list_devices" })).toEqual({ type: "devices", devices: [], pending: [] });
  await fake.core.stop();
  dir[Symbol.dispose]();
  const cases: [string, (data: string) => void, RegExp][] = [
    [
      "devices",
      (data) => writeFileSync(join(data, "devices.json"), '{"devices":[{"id":"x"}]}', { mode: 0o600 }),
      /devices.json: device 1 is not valid/,
    ],
    [
      "key",
      (data) => writeFileSync(join(data, "core-key.json"), "{oops", { mode: 0o600 }),
      /core-key.json is not JSON/,
    ],
    [
      "mode",
      (data) =>
        writeFileSync(join(data, "core-key.json"), JSON.stringify({ privateKey: "11".repeat(32) }), { mode: 0o640 }),
      /chmod 600/,
    ],
  ];
  for (const [what, before, problem] of cases) {
    const { info } = await setup({}, (data) => {
      before(data);
      if (what === "mode") chmodSync(join(data, "core-key.json"), 0o640);
    });
    expect(info.remote).toMatchObject({ listening: false, problem: expect.stringMatching(problem) });
    if (what === "key") expect(readFileSync(join(fake!.data, "core-key.json"), "utf8")).toBe("{oops");
    await fake!.core.stop();
    fake = undefined;
    dir[Symbol.dispose]();
  }
  dir = tempDir();
});

test("a stale temp file is cleared, and the stores stay the owner's alone after every write", async () => {
  const { owner } = await setup({}, (data) => writeFileSync(join(data, "devices.json.tmp"), "junk", { mode: 0o644 }));
  const { ticket } = await ask(owner, { type: "create_ticket" });
  const phone = await device({ ticket, name: "phone" });
  open.push(phone);
  await phone.next((m) => m.type === "welcome");
  expect(existsSync(join(fake!.data, "devices.json.tmp"))).toBe(false);
  for (const file of ["core-key.json", "devices.json"])
    expect(statSync(join(fake!.data, file)).mode & 0o777).toBe(0o600);
});

test("an IPv6 listen and a wildcard listen give tickets addresses a device can dial", async () => {
  const { hostPort } = await import("../src/core/config.ts");
  const { decodeTicket } = await import("../src/wire/pairing.ts");
  expect(hostPort("[::1]:7000")).toEqual({ host: "::1", port: 7000 });
  expect(hostPort("::1:7000")).toBeUndefined();
  for (const listen of ["[::1]:0", "0.0.0.0:0", "[::]:0"]) {
    dir = tempDir();
    fake = await startFake(join(dir.path, "core"), { remote: { listen }, remoteLayer: remoteLayer() });
    const owner = await fake.client();
    const { ticket } = await ask(owner, { type: "create_ticket" });
    const addresses = decodeTicket(ticket)!.addresses;
    expect(addresses.length).toBeGreaterThan(0);
    for (const a of addresses) expect(() => new URL(a)).not.toThrow();
    expect(addresses.some((a) => /\[fe[89ab]/i.test(a))).toBe(false);
    if (listen === "[::1]:0") {
      expect(addresses[0]).toMatch(/^ws:\/\/\[::1\]:\d+\/$/);
      const phone = await device({ ticket, name: "phone" });
      open.push(phone);
      await phone.next((m) => m.type === "welcome");
      phone.close();
      open.pop();
    }
    await fake.core.stop();
    fake = undefined;
    dir[Symbol.dispose]();
  }
  dir = tempDir();
});
