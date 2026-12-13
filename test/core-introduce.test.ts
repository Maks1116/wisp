import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { INTRO_LIMITS, type IntroLimits } from "../src/core/introduce.ts";
import { remoteLayer } from "../src/core/remote.ts";
import type { IntroducedCore } from "../src/protocol.ts";
import { fromHex } from "../src/wire/bytes.ts";
import { generateKeyPair, type KeyPair } from "../src/wire/noise.ts";
import { type FakeCore, startFake, tempDir } from "./support/harness.ts";
import { type Device, device } from "./support/remote.ts";

// No `expect(...).rejects` on a pending promise here: in one process it loses frames (kb/remote-tests.md).
const failing = (p: Promise<unknown>) =>
  p.then(
    () => new Error("it was not refused"),
    (e: unknown) => e,
  );
const ask = (c: { request(body: never): Promise<unknown> }, body: unknown) => c.request(body as never) as Promise<any>;
const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});

type Core = { fake: FakeCore; owner: Awaited<ReturnType<FakeCore["client"]>>; url: string; key: string };
async function core(introductions?: Partial<IntroLimits>): Promise<Core> {
  const dir = tempDir();
  const fake = await startFake(join(dir.path, "core"), {
    remote: { listen: "127.0.0.1:0" },
    remoteLayer: remoteLayer({ introductions: { ...INTRO_LIMITS, spacingMs: 0, ...introductions } }),
  });
  cleanup.push(
    () => dir[Symbol.dispose](),
    () => fake.core.stop(),
  );
  const owner = await fake.client();
  const info = (await ask(owner, { type: "core_info" })).remote;
  return { fake, owner, url: `ws://${info.address}/`, key: info.key };
}
async function paired(c: Core, name: string, approver: boolean, keyPair = generateKeyPair()): Promise<Device> {
  const { ticket } = await ask(c.owner, { type: "create_ticket", approver });
  const d = await device({ ticket, name, url: c.url }, keyPair);
  cleanup.push(() => d.close());
  await d.next((m) => m.type === "welcome");
  return d;
}
async function again(c: Core, keyPair: KeyPair): Promise<Device> {
  const d = await device({ url: c.url, coreKey: fromHex(c.key)! }, keyPair);
  cleanup.push(() => d.close());
  await d.next((m) => m.type === "welcome");
  return d;
}
const idOf = async (c: Core, name: string) =>
  (await ask(c.owner, { type: "list_devices" })).devices.find((d: { name: string }) => d.name === name).id as string;
const other: IntroducedCore = {
  name: "Desk",
  key: "ab".repeat(32),
  addresses: ["ws://192.168.1.20:7420/"],
  relay: "wss://relay.example.org/",
};

test("an approver or the core's machine introduces, a plain device may not, and the log names no key", async () => {
  const a = await core();
  const phone = await paired(a, "phone", true);
  const tablet = await paired(a, "tablet", false);
  const tabletId = await idOf(a, "tablet");
  expect(await failing(ask(tablet, { type: "introduce", device: tabletId, cores: [other] }))).toMatchObject({
    code: "forbidden",
  });
  expect(await ask(phone, { type: "introduce", device: tabletId, cores: [other] })).toEqual({
    type: "introduction",
    delivered: true,
  });
  expect(await tablet.next((m) => m.type === "introduced")).toEqual({
    type: "introduced",
    by: "phone",
    cores: [other],
  });
  tablet.seen.length = 0;
  expect(
    await ask(a.owner, { type: "introduce", device: tabletId, cores: [{ name: "Laptop", key: "cd".repeat(32) }] }),
  ).toEqual({ type: "introduction", delivered: true });
  expect(await tablet.next((m) => m.type === "introduced")).toMatchObject({ by: "this machine" });
  const log = a.fake.notes.filter((n) => n.includes("introduced"));
  expect(log).toHaveLength(2);
  expect(log[0]).toContain('phone introduced "Desk" to device');
  expect(log.join("\n")).not.toMatch(/abab|cdcd|192\.168/);
});

test("each field of an introduction is checked", async () => {
  const a = await core();
  await paired(a, "tablet", false);
  const id = await idOf(a, "tablet");
  const refused = async (cores: unknown, device = id) =>
    expect(await failing(ask(a.owner, { type: "introduce", device, cores }))).toMatchObject({ code: "bad_request" });
  await refused([other], "nosuchdevice");
  await refused([]);
  await refused("Desk");
  await refused(Array.from({ length: 9 }, (_, i) => ({ ...other, name: `core ${i}` })));
  for (const key of ["AB".repeat(32), "ab".repeat(31), "ab".repeat(33), "zz".repeat(32), 7])
    await refused([{ ...other, key }]);
  for (const name of ["", "  ", "x".repeat(41), "a\nb", "a‮b", 3]) await refused([{ ...other, name }]);
  for (const addresses of [
    Array(5).fill("ws://h:1/"),
    ["http://h:1/"],
    ["ws://u:p@h:1/"],
    ["ws://h:1/#x"],
    [`ws://${"h".repeat(260)}:1/`],
    "ws://h:1/",
    [1],
  ])
    await refused([{ ...other, addresses }]);
  for (const relay of ["https://relay.example.org", "wss://relay.example.org/path", "wss://u@relay.example.org", 5])
    await refused([{ ...other, relay }]);
  expect(
    await ask(a.owner, {
      type: "introduce",
      device: id,
      cores: Array.from({ length: 8 }, (_, i) => ({
        name: `${i}${"é".repeat(39)}`,
        key: `${i}`.padStart(64, "a"),
        addresses: Array(4).fill(`ws://h${i}:1/`),
      })),
    }),
  ).toMatchObject({ delivered: true });
});

test("an introduction waits for a device that is away, the newest one only, and is not on disk", async () => {
  const a = await core();
  const keys = generateKeyPair();
  const tablet = await paired(a, "tablet", false, keys);
  const id = await idOf(a, "tablet");
  tablet.close();
  await tablet.closed;
  await Bun.sleep(50);
  expect(await ask(a.owner, { type: "introduce", device: id, cores: [other] })).toEqual({
    type: "introduction",
    delivered: false,
  });
  const newest = { name: "Newest", key: "ef".repeat(32) };
  expect(await ask(a.owner, { type: "introduce", device: id, cores: [newest] })).toEqual({
    type: "introduction",
    delivered: false,
  });
  const raw = await Array.fromAsync(new Bun.Glob("**/*").scan({ cwd: a.fake.data, onlyFiles: true }), (f) =>
    Bun.file(join(a.fake.data, f)).text(),
  );
  expect(raw.join("\n")).not.toContain("Newest");
  const back = await again(a, keys);
  expect(await back.next((m) => m.type === "introduced")).toEqual({
    type: "introduced",
    by: "this machine",
    cores: [newest],
  });
  back.close();
  await back.closed;
  await Bun.sleep(50);
  const third = await again(a, keys);
  await Bun.sleep(100);
  expect(third.seen.filter((m) => m.type === "introduced")).toEqual([]);
});

test("a held introduction expires, and past the bound the oldest is dropped", async () => {
  const a = await core({ holdMs: 300, held: 2 });
  const keys = [generateKeyPair(), generateKeyPair(), generateKeyPair()];
  const ids: string[] = [];
  for (const [i, k] of keys.entries()) {
    const d = await paired(a, `t${i}`, false, k);
    ids.push(await idOf(a, `t${i}`));
    d.close();
    await d.closed;
  }
  await Bun.sleep(50);
  for (const id of ids)
    expect(await ask(a.owner, { type: "introduce", device: id, cores: [other] })).toMatchObject({ delivered: false });
  const got = async (k: KeyPair) => {
    const d = await again(a, k);
    await Bun.sleep(100);
    return d.seen.some((m) => m.type === "introduced");
  };
  expect(await got(keys[0]!)).toBe(false);
  expect(await got(keys[2]!)).toBe(true);
  await Bun.sleep(350);
  expect(await got(keys[1]!)).toBe(false);
});

test("the whole path: the phone lets a tablet paired with A into B, with no ticket for B", async () => {
  const a = await core();
  const b = await core();
  const phoneKeys = generateKeyPair();
  const phoneA = await paired(a, "phone", true, phoneKeys);
  const phoneB = await paired(b, "phone", true, phoneKeys);
  const tabletKeys = generateKeyPair();
  const tablet = await paired(a, "tablet", false, tabletKeys);
  // The phone learns the tablet's key from A's list, approves it on B, then introduces B through A.
  const listed = (await ask(phoneA, { type: "list_devices" })).devices.find(
    (d: { name: string }) => d.name === "tablet",
  );
  expect(listed).toMatchObject({ connected: true, approver: false });
  expect(await ask(phoneB, { type: "approve_device", key: listed.key, name: "tablet" })).toEqual({ type: "done" });
  expect(
    (await ask(b.owner, { type: "list_devices" })).devices.find((d: { name: string }) => d.name === "tablet"),
  ).toMatchObject({ approver: false });
  expect(
    await ask(phoneA, { type: "introduce", device: listed.id, cores: [{ name: "B", key: b.key, addresses: [b.url] }] }),
  ).toMatchObject({ delivered: true });
  const told = await tablet.next((m) => m.type === "introduced");
  if (told.type !== "introduced") throw new Error("not an introduction");
  const [intro] = told.cores;
  const onB = await device({ url: intro!.addresses![0]!, coreKey: fromHex(intro!.key)! }, tabletKeys);
  cleanup.push(() => onB.close());
  expect(await onB.next((m) => m.type === "welcome")).toMatchObject({ device: { name: "tablet" } });
  expect(onB.verified).toBe(true);
  expect(await failing(ask(onB, { type: "list_devices" }))).toMatchObject({ code: "forbidden" });
});

test("the approver flag is granted or changed only on the core's machine, a remote approver adds plain devices", async () => {
  const a = await core();
  const phone = await paired(a, "phone", true);
  await paired(a, "laptop", false);
  const laptop = await idOf(a, "laptop");
  const forbidden = async (body: unknown) => {
    const e = await failing(ask(phone, body));
    expect(e).toMatchObject({ code: "forbidden", message: expect.stringContaining("core's machine") });
  };
  await forbidden({ type: "approve_device", key: "12".repeat(32), name: "x", approver: true });
  await forbidden({ type: "approve_device", pending: "abc", name: "x", approver: true });
  await forbidden({ type: "create_ticket", approver: true });
  await forbidden({ type: "set_device", device: laptop, approver: true });
  await forbidden({ type: "set_device", device: laptop, approver: false });
  await forbidden({ type: "set_device", device: laptop, name: "x", approver: true });
  expect(await ask(phone, { type: "approve_device", key: "34".repeat(32), name: "plain" })).toEqual({ type: "done" });
  expect(
    await ask(phone, { type: "approve_device", key: "56".repeat(32), name: "plain too", approver: false }),
  ).toEqual({ type: "done" });
  expect(await ask(phone, { type: "create_ticket" })).toMatchObject({ type: "ticket" });
  expect(await ask(phone, { type: "set_device", device: laptop, name: "Laptop" })).toEqual({ type: "done" });
  const listed = (await ask(a.owner, { type: "list_devices" })).devices;
  expect(listed.filter((d: { approver: boolean }) => d.approver).map((d: { name: string }) => d.name)).toEqual([
    "phone",
  ]);
  expect(await ask(a.owner, { type: "set_device", device: laptop, approver: true })).toEqual({ type: "done" });
  expect(await ask(phone, { type: "revoke_device", device: laptop })).toEqual({ type: "done" });
});

test("approving a key or a device that is already paired changes nothing, from a device or the core's machine", async () => {
  const a = await core();
  const phone = await paired(a, "phone", true);
  const laptopKeys = generateKeyPair();
  const laptop = await paired(a, "laptop", true, laptopKeys);
  const key = (await ask(a.owner, { type: "list_devices" })).devices.find(
    (d: { name: string }) => d.name === "laptop",
  ).key;
  const id = await idOf(a, "laptop");
  const same = { type: "already_paired", device: { id, name: "laptop", approver: true } };
  expect(await ask(phone, { type: "approve_device", key, name: "renamed" })).toEqual(same);
  expect(await ask(phone, { type: "approve_device", key, name: "renamed", approver: false })).toEqual(same);
  expect(await ask(a.owner, { type: "approve_device", key, name: "renamed", approver: false })).toEqual(same);
  // A paired device that presents a plain ticket is welcomed as it is: the ticket cannot re-flag it.
  laptop.close();
  await laptop.closed;
  const { ticket } = await ask(a.owner, { type: "create_ticket", approver: false });
  const back = await device({ ticket, name: "other name", url: a.url }, laptopKeys);
  cleanup.push(() => back.close());
  await back.next((m) => m.type === "welcome");
  expect((await ask(a.owner, { type: "list_devices" })).devices.find((d: { id: string }) => d.id === id)).toMatchObject(
    { name: "laptop", approver: true },
  );
});

test("a held introduction is dropped when its device is revoked, and introductions to one device are spaced", async () => {
  const a = await core({ spacingMs: 400 });
  const keys = generateKeyPair();
  const tablet = await paired(a, "tablet", false, keys);
  const id = await idOf(a, "tablet");
  const key = (await ask(a.owner, { type: "list_devices" })).devices.find((d: { id: string }) => d.id === id).key;
  await paired(a, "other", false);
  const otherId = await idOf(a, "other");
  tablet.close();
  await tablet.closed;
  await Bun.sleep(50);
  expect(await ask(a.owner, { type: "introduce", device: id, cores: [other] })).toMatchObject({ delivered: false });
  expect(await failing(ask(a.owner, { type: "introduce", device: id, cores: [other] }))).toMatchObject({
    code: "bad_request",
    message: expect.stringContaining("wait a few seconds"),
  });
  expect(await ask(a.owner, { type: "introduce", device: otherId, cores: [other] })).toMatchObject({ delivered: true });
  await ask(a.owner, { type: "revoke_device", device: id });
  await ask(a.owner, { type: "approve_device", key, name: "tablet" });
  const back = await again(a, keys);
  await Bun.sleep(100);
  expect(back.seen.filter((m) => m.type === "introduced")).toEqual([]);
  expect(await ask(a.owner, { type: "introduce", device: id, cores: [other] })).toMatchObject({ delivered: true });
});

test("core_info gives the addresses a device dials, as a ticket does, to the core's machine and approvers only", async () => {
  const a = await core();
  const info = (await ask(a.owner, { type: "core_info" })).remote;
  expect(info.addresses).toEqual([`ws://${info.address}/`]);
  const { decodeTicket } = await import("../src/wire/pairing.ts");
  expect(decodeTicket((await ask(a.owner, { type: "create_ticket" })).ticket)!.addresses).toEqual(info.addresses);
  const phone = await paired(a, "phone", true);
  const tablet = await paired(a, "tablet", false);
  expect((await ask(phone, { type: "core_info" })).remote).toMatchObject({
    address: info.address,
    addresses: info.addresses,
  });
  const plain = (await ask(tablet, { type: "core_info" })).remote;
  expect(plain).toMatchObject({ listening: true, key: info.key });
  expect(plain.address).toBeUndefined();
  expect(plain.addresses).toBeUndefined();
  // Pushed after the profiles are asked again: the same filter.
  await ask(a.owner, { type: "refresh_profile", profile: "default" });
  const pushed = (d: Device) => d.next((m) => m.type === "core_info");
  expect(((await pushed(phone)) as { remote: { addresses?: string[] } }).remote.addresses).toEqual(info.addresses);
  const toTablet = (await pushed(tablet)) as { remote: { address?: string; addresses?: string[]; key: string } };
  expect(toTablet.remote).toMatchObject({ key: info.key });
  expect(toTablet.remote.address ?? toTablet.remote.addresses).toBeUndefined();
});
