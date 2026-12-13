import { afterEach, expect, test } from "bun:test";
import { homedir } from "node:os";
import { join } from "node:path";
import { type RemoteLimits, remoteLayer } from "../src/core/remote.ts";
import type { CoreMessage, Device as DeviceInfo, PendingDevice, RequestBody } from "../src/protocol.ts";
import { toHex } from "../src/wire/bytes.ts";
import { DialError } from "../src/wire/dial.ts";
import { generateKeyPair } from "../src/wire/noise.ts";
import { tinyPng } from "./support/fake.ts";
import { type FakeCore, startFake, tempDir, type Watched } from "./support/harness.ts";
import { type Device, device } from "./support/remote.ts";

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

async function setup(limits: Partial<RemoteLimits> = {}, extra: Parameters<typeof startFake>[1] = {}) {
  dir = tempDir();
  fake = await startFake(join(dir.path, "core"), {
    remote: { listen: "127.0.0.1:0" },
    remoteLayer: remoteLayer({ handshakeMs: 1000, ...limits }),
    ...extra,
  });
  const owner = await fake.client();
  const info = await owner.request({ type: "core_info" });
  expect(info.remote).toMatchObject({ listen: "127.0.0.1:0", listening: true });
  url = `ws://${info.remote!.address}/`;
  return owner;
}

const ask = (c: Watched | Device, body: RequestBody) => c.request(body) as Promise<any>;
const keep = (d: Device) => {
  open.push(d);
  return d;
};
/** The error a request was refused with. See kb/remote-tests.md for why not `.rejects`. */
const failing = (p: Promise<unknown>) =>
  p.then(
    () => new Error("it was not refused"),
    (e: unknown) => e,
  );

async function until(check: () => boolean, ms = 3000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out");
    await Bun.sleep(5);
  }
}

/** A device pairs by comparing codes: it waits, the owner sees the same code and approves. */
async function pairByCode(owner: Watched, name: string, approver?: boolean): Promise<Device> {
  const d = keep(await device({ url, name: "my phone" }));
  const pending = (await d.next((m) => m.type === "pending")) as Extract<CoreMessage, { type: "pending" }>;
  expect(pending.code).toBe(d.code);
  const { pending: waiting } = (await ask(owner, { type: "list_devices" })) as { pending: PendingDevice[] };
  const entry = waiting.find((w) => w.key === toHex(d.keyPair.publicKey))!;
  expect(entry).toMatchObject({ code: d.code, name: "my phone", address: "127.0.0.1" });
  await ask(owner, {
    type: "approve_device",
    pending: entry.pending,
    name,
    ...(approver === undefined ? {} : { approver }),
  });
  await d.next((m) => m.type === "welcome");
  return d;
}

test("a device pairs by code, then prompts over the channel, and the log names the device", async () => {
  const owner = await setup();
  const phone = await pairByCode(owner, "phone");
  const welcome = phone.seen.find((m) => m.type === "welcome") as Extract<CoreMessage, { type: "welcome" }>;
  expect(welcome).toMatchObject({ local: false, device: { name: "phone" }, home: homedir(), cwd: process.cwd() });
  const { session } = await ask(phone, { type: "create_session", cwd: dir.path });
  await ask(phone, { type: "attach", session: session.id, from: 0 });
  await ask(phone, {
    type: "prompt",
    session: session.id,
    text: "hello",
    images: [{ mime: "image/png", data: tinyPng().toString("base64") }],
  });
  await phone.next((m) => m.type === "event" && m.event.type === "turn_ended");
  const prompt = phone.events().find((e) => e.type === "prompt")!;
  expect(prompt.by).toMatchObject({ kind: "user", device: { name: "phone" } });
  expect(phone.events().some((e) => e.type === "message" && e.text === "Hello")).toBe(true);
  expect(
    await failing(ask(phone, { type: "prompt", session: session.id, text: "x", images: [{ path: "/etc/hostname" }] })),
  ).toMatchObject({ code: "local_only" });
  expect(await failing(ask(phone, { type: "shutdown" }))).toMatchObject({ code: "local_only" });
  const listed = (await ask(owner, { type: "list_devices" })) as { devices: DeviceInfo[] };
  expect(listed.devices).toEqual([expect.objectContaining({ name: "phone", approver: true, connected: true })]);
  expect(fake!.notes.join("\n")).toContain("paired by code");
});

test("a ticket pairs once without codes, and is burnt by its first use", async () => {
  const owner = await setup();
  const { ticket } = await ask(owner, { type: "create_ticket" });
  expect(ticket.startsWith("wisp1:")).toBe(true);
  const laptop = keep(await device({ ticket, name: "laptop" }));
  await laptop.next((m) => m.type === "welcome");
  expect(laptop.seen.some((m) => m.type === "pending")).toBe(false);
  const again = keep(await device({ ticket, name: "thief" }));
  await expect(again.next((m) => m.type === "error")).resolves.toMatchObject({ code: "forbidden" });
  await again.closed;
  const { devices } = await ask(owner, { type: "list_devices" });
  expect(devices.map((d: DeviceInfo) => [d.name, d.approver])).toEqual([["laptop", true]]);
});

test("a wrong secret burns the ticket, and an expired ticket is refused", async () => {
  const owner = await setup({ pairingMs: 200 });
  const { ticket } = await ask(owner, { type: "create_ticket" });
  const forged = ticket.slice(0, 20) + (ticket[20] === "A" ? "B" : "A") + ticket.slice(21);
  const bad = keep(await device({ ticket: forged }));
  await expect(bad.next((m) => m.type === "error")).resolves.toMatchObject({ code: "forbidden" });
  const late = keep(await device({ ticket }));
  await expect(late.next((m) => m.type === "error")).resolves.toMatchObject({ code: "forbidden" });
  const fresh = (await ask(owner, { type: "create_ticket" })).ticket;
  await Bun.sleep(250);
  const expired = keep(await device({ ticket: fresh }));
  await expect(expired.next((m) => m.type === "error")).resolves.toMatchObject({ code: "forbidden" });
  expect((await ask(owner, { type: "list_devices" })).devices).toEqual([]);
});

test("the client refuses a core whose key is not the pinned one, ticket or not", async () => {
  const owner = await setup();
  const { ticket } = await ask(owner, { type: "create_ticket" });
  const other = toHex(generateKeyPair().publicKey);
  const { fromBase64Url, toBase64Url } = await import("../src/wire/bytes.ts");
  const bytes = fromBase64Url(ticket.slice(6))!;
  bytes.set(Uint8Array.from(Buffer.from(other, "hex")), 24);
  await expect(device({ ticket: `wisp1:${toBase64Url(bytes)}` })).rejects.toBeInstanceOf(DialError);
  await expect(device({ url, coreKey: generateKeyPair().publicKey })).rejects.toThrow("not the one pinned");
});

test("a revoked device is cut off at once and must ask again", async () => {
  const owner = await setup();
  const phone = await pairByCode(owner, "phone");
  const { devices } = await ask(owner, { type: "list_devices" });
  await ask(owner, { type: "revoke_device", device: devices[0].id });
  await phone.closed;
  const back = keep(await device({ url }, phone.keyPair));
  await expect(back.next((m) => m.type === "pending")).resolves.toBeDefined();
  expect(back.seen.some((m) => m.type === "welcome")).toBe(false);
  expect(await failing(ask(back, { type: "list_sessions" }))).toMatchObject({ code: "forbidden" });
  back.close();
  // Connecting as a known device only, it is refused at once and never waits.
  const plain = keep(await device({ url, pair: false, coreKey: phone.coreKey }, phone.keyPair));
  expect(await plain.next((m) => m.type === "error")).toMatchObject({
    code: "forbidden",
    message: "this device is not paired",
  });
  expect(plain.code).toBe("");
  expect(plain.seen.some((m) => m.type === "pending")).toBe(false);
});

test("a device may unpair itself only: its connections close, the owner hears of it, and it is no longer known", async () => {
  const owner = await setup();
  const phone = await pairByCode(owner, "phone");
  const second = keep(await device({ url, pair: false, coreKey: phone.coreKey }, phone.keyPair));
  await second.next((m) => m.type === "welcome");
  expect(await failing(ask(owner, { type: "unpair" }))).toMatchObject({
    code: "bad_request",
    message: "only a paired device can unpair itself",
  });
  const laptop = await pairByCode(owner, "laptop", true);
  const pushes = laptop.seen.filter((m) => m.type === "devices").length;
  expect(await ask(phone, { type: "unpair" })).toEqual({ type: "done" });
  await phone.closed;
  await second.closed;
  // Trusted connections hear of it: an approver gets the new list, without the phone.
  await until(() => laptop.seen.filter((m) => m.type === "devices").length > pushes);
  const last = laptop.seen.findLast((m) => m.type === "devices") as { devices: DeviceInfo[] };
  expect(last.devices.map((d) => d.name)).toEqual(["laptop"]);
  expect((await ask(owner, { type: "list_devices" })).devices.map((d: DeviceInfo) => d.name)).toEqual(["laptop"]);
  expect(fake!.notes.some((n) => n.endsWith("unpaired by itself"))).toBe(true);
  const back = keep(await device({ url, pair: false, coreKey: phone.coreKey }, phone.keyPair));
  expect(await back.next((m) => m.type === "error")).toMatchObject({
    code: "forbidden",
    message: "this device is not paired",
  });
});

test("a key approved before it ever connected is simply known", async () => {
  const owner = await setup();
  const keyPair = generateKeyPair();
  await ask(owner, { type: "approve_device", key: toHex(keyPair.publicKey), name: "tablet", approver: false });
  const coreKey = Buffer.from((await ask(owner, { type: "core_info" })).remote.key, "hex");
  const tablet = keep(await device({ url, coreKey }, keyPair));
  await tablet.next((m) => m.type === "welcome");
  expect(tablet.seen.some((m) => m.type === "pending")).toBe(false);
});

test("a device that is not an approver is refused every device request, and the flag can be given later", async () => {
  const owner = await setup();
  const phone = await pairByCode(owner, "phone", false);
  for (const body of [
    { type: "list_devices" },
    { type: "approve_device", key: toHex(generateKeyPair().publicKey), name: "x" },
    { type: "reject_device", pending: "x" },
    { type: "revoke_device", device: "x" },
    { type: "set_device", device: "x", name: "y" },
    { type: "create_ticket" },
  ] as RequestBody[])
    expect(await failing(ask(phone, body))).toMatchObject({ code: "forbidden" });
  const id = (await ask(owner, { type: "list_devices" })).devices[0].id;
  await ask(owner, { type: "set_device", device: id, approver: true });
  const { ticket } = await ask(phone, { type: "create_ticket" });
  const next = keep(await device({ ticket, name: "watch" }));
  await next.next((m) => m.type === "welcome");
  const listed = (await ask(owner, { type: "list_devices" })).devices as DeviceInfo[];
  expect(listed.find((d) => d.name === "watch")!.approver).toBe(false);
});

test("waiting devices expire, and their number is capped per address", async () => {
  const owner = await setup({ pairingMs: 150, pendingPerAddress: 2 });
  const a = keep(await device({ url }));
  const b = keep(await device({ url }));
  await a.next((m) => m.type === "pending");
  await b.next((m) => m.type === "pending");
  const c = keep(await device({ url }));
  await expect(c.next((m) => m.type === "error")).resolves.toMatchObject({ code: "forbidden" });
  await Promise.all([a.closed, b.closed]);
  expect((await ask(owner, { type: "list_devices" })).pending).toEqual([]);
});
