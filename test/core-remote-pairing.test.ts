import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { type RemoteLimits, remoteLayer } from "../src/core/remote.ts";
import { type CoreMessage, type Device as DeviceInfo, PROTOCOL, type RequestBody } from "../src/protocol.ts";
import { fromHex, toHex } from "../src/wire/bytes.ts";
import { DialError } from "../src/wire/dial.ts";
import { generateKeyPair, Handshake } from "../src/wire/noise.ts";
import { pairingCode, pairingCommit } from "../src/wire/pairing.ts";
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

async function setup(limits: Partial<RemoteLimits> = {}) {
  dir = tempDir();
  fake = await startFake(join(dir.path, "core"), {
    remote: { listen: "127.0.0.1:0" },
    remoteLayer: remoteLayer({ handshakeMs: 1000, ...limits }),
  });
  const owner = await fake.client();
  url = `ws://${(await owner.request({ type: "core_info" })).remote!.address}/`;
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
const nonce = () => crypto.getRandomValues(new Uint8Array(32));

async function byTicket(from: Watched | Device, name: string, approver?: boolean): Promise<Device> {
  const { ticket } = await ask(from, { type: "create_ticket", ...(approver === undefined ? {} : { approver }) });
  const d = keep(await device({ ticket, name }));
  await d.next((m) => m.type === "welcome");
  return d;
}

async function until(check: () => boolean, ms = 3000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out");
    await Bun.sleep(5);
  }
}

test("a reveal that does not match its commitment is refused, and an honest one gives the code the owner sees", async () => {
  const owner = await setup();
  // The device's side, as the middle faces it: the device commits, the middle answers, the device reveals.
  const device = new Handshake("initiator", generateKeyPair());
  const middleAsCore = new Handshake("responder", generateKeyPair());
  middleAsCore.read(device.write());
  device.read(middleAsCore.write());
  middleAsCore.read(device.write());
  const deviceNonce = nonce();
  const shownOnDevice = pairingCode(device.hash, deviceNonce, nonce());
  // The core's side: nothing it sends before the reveal depends on a code, and the reveal is bound.
  const middle = await rawChannel(url);
  const chan = middle.lines(await middle.handshake());
  const committed = nonce();
  chan.send({
    type: "hello",
    protocol: PROTOCOL,
    client: "middle",
    pair: { name: "phone", commit: toHex(pairingCommit(committed)) },
  });
  const answer = await chan.next();
  expect(answer.type).toBe("pair_nonce");
  const coreNonce = fromHex(answer.nonce)!;
  // Searching for a nonce whose code matches the device's is the only move left. It cannot be revealed.
  let forged: Uint8Array | undefined;
  for (let i = 0; i < 20_000 && !forged; i++) {
    const candidate = nonce();
    if (pairingCode(chan.hash, candidate, coreNonce) === shownOnDevice) forged = candidate;
  }
  chan.send({ type: "pair_reveal", nonce: toHex(forged ?? nonce()) });
  expect(await chan.next()).toMatchObject({ type: "error", code: "forbidden" });
  await middle.done;
  expect((await ask(owner, { type: "list_devices" })).pending).toEqual([]);
  // An honest reveal gives a code the middle could not steer, which the core shows to the owner.
  const honest = await rawChannel(url);
  const line = honest.lines(await honest.handshake());
  line.send({
    type: "hello",
    protocol: PROTOCOL,
    client: "middle",
    pair: { name: "phone", commit: toHex(pairingCommit(committed)) },
  });
  const fresh = fromHex((await line.next()).nonce)!;
  line.send({ type: "pair_reveal", nonce: toHex(committed) });
  const pending = await line.next();
  expect(pending).toMatchObject({ type: "pending", code: pairingCode(line.hash, committed, fresh) });
  expect(pending.code).toHaveLength(8);
  expect((await ask(owner, { type: "list_devices" })).pending[0].code).toBe(pending.code);
});

test("with a code small enough to search, the middle party finds a nonce that would match, and the commitment stops it", async () => {
  // Two digits, through a limit only tests set: a match is found within a few hundred tries.
  const owner = await setup({ codeDigits: 2 });
  const shownOnDevice = "42";
  const middle = await rawChannel(url);
  const chan = middle.lines(await middle.handshake());
  const committed = nonce();
  chan.send({
    type: "hello",
    protocol: PROTOCOL,
    client: "middle",
    pair: { name: "phone", commit: toHex(pairingCommit(committed)) },
  });
  const coreNonce = fromHex((await chan.next()).nonce)!;
  let forged: Uint8Array | undefined;
  for (let i = 0; i < 100_000 && !forged; i++) {
    const candidate = nonce();
    if (pairingCode(chan.hash, candidate, coreNonce, 2) === shownOnDevice) forged = candidate;
  }
  expect(forged).toBeDefined();
  chan.send({ type: "pair_reveal", nonce: toHex(forged!) });
  expect(await chan.next()).toMatchObject({
    type: "error",
    code: "forbidden",
    message: "the pairing nonce does not match its commitment",
  });
  await middle.done;
  expect((await ask(owner, { type: "list_devices" })).pending).toEqual([]);
});

test("a handshake payload is refused both ways, and a hello without ticket or commitment is turned away", async () => {
  await setup();
  for (const payloads of [{ first: new Uint8Array([1]) }, { third: new Uint8Array([1]) }]) {
    const c = await rawChannel(url);
    await c.handshake(payloads).catch(() => undefined);
    await c.done;
  }
  expect(fake!.notes.filter((n) => n.includes("a handshake payload")).length).toBe(2);
  const bare = await rawChannel(url);
  const chan = bare.lines(await bare.handshake());
  chan.send({ type: "hello", protocol: PROTOCOL, client: "x" });
  expect(await chan.next()).toMatchObject({ type: "error", code: "forbidden" });
});

test("dial() shows its own eight digits and they match what the owner sees", async () => {
  const owner = await setup();
  const d = keep(await device({ url, name: "phone" }));
  const pending = (await d.next((m) => m.type === "pending")) as Extract<CoreMessage, { type: "pending" }>;
  expect(d.code).toMatch(/^\d{8}$/);
  expect(pending.code).toBe(d.code);
  expect(d.seen.some((m) => (m.type as string) === "pair_nonce")).toBe(false);
  expect((await ask(owner, { type: "list_devices" })).pending[0].code).toBe(d.code);
});

test("a ticket a known device presents is burnt all the same", async () => {
  const owner = await setup();
  const phone = await byTicket(owner, "phone");
  const { ticket } = await ask(owner, { type: "create_ticket" });
  const again = keep(await device({ ticket, name: "phone" }, phone.keyPair));
  await again.next((m) => m.type === "welcome");
  const other = keep(await device({ ticket, name: "tablet" }));
  await expect(other.next((m) => m.type === "error")).resolves.toMatchObject({ code: "forbidden" });
});

test("a refused dial to a core with another key leaves the ticket unburnt", async () => {
  const owner = await setup();
  const { ticket } = await ask(owner, { type: "create_ticket" });
  const { fromBase64Url, toBase64Url } = await import("../src/wire/bytes.ts");
  const bytes = fromBase64Url(ticket.slice(6))!;
  bytes.set(generateKeyPair().publicKey, 24);
  expect(await failing(device({ ticket: `wisp1:${toBase64Url(bytes)}` }))).toBeInstanceOf(DialError);
  const d = keep(await device({ ticket, name: "phone" }));
  await d.next((m) => m.type === "welcome");
});

test("approving the key of a device that waits lets it in at once and lists it once", async () => {
  const owner = await setup();
  const d = keep(await device({ url, name: "phone" }));
  await d.next((m) => m.type === "pending");
  await ask(owner, { type: "approve_device", key: toHex(d.keyPair.publicKey), name: "phone" });
  await d.next((m) => m.type === "welcome");
  const listed = await ask(owner, { type: "list_devices" });
  expect(listed.pending).toEqual([]);
  expect(listed.devices).toEqual([expect.objectContaining({ name: "phone", connected: true })]);
});

test("a rename reaches the device's live connections, and its events carry the new name", async () => {
  const owner = await setup();
  const phone = await byTicket(owner, "phone");
  const id = (await ask(owner, { type: "list_devices" })).devices[0].id;
  await ask(owner, { type: "set_device", device: id, name: "work phone" });
  const { session } = await ask(phone, { type: "create_session", cwd: dir.path });
  expect(session.agents.length).toBeGreaterThan(0);
  await ask(phone, { type: "attach", session: session.id, from: 0 });
  const created = phone.events().find((e) => e.type === "session_created")!;
  expect(created.by).toMatchObject({ device: { name: "work phone" } });
});

test("a remote approver: its approvals default to non-approver, it can revoke, and it can lose the right", async () => {
  const owner = await setup();
  const laptop = await byTicket(owner, "laptop");
  const devicesPush = () => laptop.seen.filter((m) => m.type === "devices").length;
  const before = devicesPush();
  const phone = await byTicket(laptop, "phone");
  await until(() => devicesPush() > before);
  const pairedPush = laptop.seen.findLast((m) => m.type === "device_paired");
  expect(pairedPush).toMatchObject({ device: { name: "phone" }, how: "ticket" });
  const waiting = keep(await device({ url, name: "tablet" }));
  await waiting.next((m) => m.type === "pending");
  const { pending } = await ask(laptop, { type: "list_devices" });
  await ask(laptop, { type: "approve_device", pending: pending[0].pending, name: "tablet" });
  await waiting.next((m) => m.type === "welcome");
  const listed = (await ask(owner, { type: "list_devices" })).devices as DeviceInfo[];
  expect(listed.find((d) => d.name === "phone")!.approver).toBe(false);
  expect(listed.find((d) => d.name === "tablet")!.approver).toBe(false);
  await ask(laptop, { type: "revoke_device", device: listed.find((d) => d.name === "phone")!.id });
  await phone.closed;
  await ask(owner, { type: "set_device", device: listed.find((d) => d.name === "laptop")!.id, approver: false });
  expect(await failing(ask(laptop, { type: "list_devices" }))).toMatchObject({ code: "forbidden" });
});

test("reject_device turns a waiting device away, and a fifth ticket cancels the oldest", async () => {
  const owner = await setup();
  const d = keep(await device({ url, name: "stranger" }));
  await d.next((m) => m.type === "pending");
  const { pending } = await ask(owner, { type: "list_devices" });
  await ask(owner, { type: "reject_device", pending: pending[0].pending });
  await expect(d.next((m) => m.type === "error")).resolves.toMatchObject({ code: "forbidden" });
  expect((await ask(owner, { type: "list_devices" })).pending).toEqual([]);
  const tickets: string[] = [];
  for (let i = 0; i < 5; i++) tickets.push((await ask(owner, { type: "create_ticket" })).ticket);
  const oldest = keep(await device({ ticket: tickets[0]!, name: "a" }));
  await expect(oldest.next((m) => m.type === "error")).resolves.toMatchObject({ code: "forbidden" });
  const second = keep(await device({ ticket: tickets[1]!, name: "b" }));
  await second.next((m) => m.type === "welcome");
});

test("approving a known key again changes nothing, renaming renames its live connections, and a reveal no longer owed passes quietly", async () => {
  const owner = await setup();
  const phone = await byTicket(owner, "phone");
  expect(
    await ask(owner, { type: "approve_device", key: toHex(phone.keyPair.publicKey), name: "other" }),
  ).toMatchObject({ type: "already_paired", device: { name: "phone" } });
  const id = (await ask(owner, { type: "list_devices" })).devices[0].id;
  await ask(owner, { type: "set_device", device: id, name: "renamed" });
  const { session } = await ask(phone, { type: "create_session", cwd: dir.path });
  await ask(phone, { type: "attach", session: session.id, from: 0 });
  expect(phone.events().find((e) => e.type === "session_created")!.by).toMatchObject({ device: { name: "renamed" } });
  const keyPair = generateKeyPair();
  const raw = await rawChannel(url, keyPair);
  const chan = raw.lines(await raw.handshake());
  const committed = nonce();
  chan.send({
    type: "hello",
    protocol: PROTOCOL,
    client: "raw",
    pair: { name: "tab", commit: toHex(pairingCommit(committed)) },
  });
  expect((await chan.next()).type).toBe("pair_nonce");
  await ask(owner, { type: "approve_device", key: toHex(keyPair.publicKey), name: "tab" });
  expect((await chan.next()).type).toBe("welcome");
  chan.send({ type: "pair_reveal", nonce: toHex(committed) });
  chan.send({ type: "list_sessions", id: 7 });
  let reply = await chan.next();
  while (reply.type !== "reply" && reply.type !== "error") reply = await chan.next();
  expect(reply).toMatchObject({ type: "reply", id: 7 });
});
