import { afterEach, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { type RemoteLimits, remoteLayer } from "../src/core/remote.ts";
import type { CoreMessage, RequestBody } from "../src/protocol.ts";
import { toHex } from "../src/wire/bytes.ts";
import { decodeTicket, encodeTicket } from "../src/wire/pairing.ts";
import { type FakeCore, startFake, tempDir, type Watched } from "./support/harness.ts";
import { type Device, device, rawChannel } from "./support/remote.ts";

let dir: ReturnType<typeof tempDir>;
let fake: FakeCore | undefined;
let url = "";
const open: Device[] = [];
const EMAIL = "owner@example.test";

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
    remoteLayer: remoteLayer({ handshakeMs: 300, ...limits }),
    ...extra,
  });
  const owner = await fake.client();
  url = `ws://${(await owner.request({ type: "core_info" })).remote!.address}/`;
  return owner;
}

const ask = (c: Watched | Device, body: RequestBody) => c.request(body) as Promise<any>;

async function paired(owner: Watched): Promise<Device> {
  const { ticket } = await ask(owner, { type: "create_ticket" });
  const d = await device({ ticket, name: "phone" });
  open.push(d);
  await d.next((m) => m.type === "welcome");
  return d;
}

test("a frame over 65535 bytes, a changed byte, or text where binary belongs closes the channel", async () => {
  const owner = await setup();
  await paired(owner);
  const big = await rawChannel(url);
  await big.handshake();
  big.ws.send(new Uint8Array(70_000));
  expect((await big.done).code).toBe(1009);
  const tampered = await rawChannel(url);
  const { send } = await tampered.handshake();
  const frame = send.encrypt(
    new Uint8Array(0),
    new TextEncoder().encode('{"type":"hello","protocol":1,"client":"x"}\n'),
  );
  frame[3]! ^= 1;
  tampered.ws.send(frame);
  await tampered.done;
  expect(fake!.notes.some((n) => n.includes("failed its authentication"))).toBe(true);
  const text = await rawChannel(url);
  text.ws.send("hello");
  await text.done;
});

test("a handshake left unfinished is closed, and too many connections from one address are turned away", async () => {
  await setup({ perAddress: 3 });
  const idle = await rawChannel(url);
  expect((await idle.done).code).toBe(1006);
  await rawChannel(url).then((c) => c.ws.close());
  await rawChannel(url).then((c) => c.ws.close());
  await expect(rawChannel(url)).rejects.toThrow();
  expect(fake!.notes.some((n) => n.includes("too many"))).toBe(true);
});

test("the owner sees each pairing happen, and a ticket names where to reach the core and pins its key", async () => {
  const owner = await setup();
  const info = await owner.request({ type: "core_info" });
  const { ticket } = await ask(owner, { type: "create_ticket" });
  const parsed = decodeTicket(ticket)!;
  expect(toHex(parsed.coreKey)).toBe(info.remote!.key!);
  expect(parsed.addresses).toEqual([url]);
  expect(encodeTicket(parsed)).toBe(ticket);
  const d = await device({ ticket, name: "phone" });
  open.push(d);
  await d.next((m) => m.type === "welcome");
  const deadline = Date.now() + 2000;
  const pushed = () => (owner.statuses as unknown as CoreMessage[]).find((m) => m.type === "device_paired");
  while (!pushed() && Date.now() < deadline) await Bun.sleep(5);
  expect(pushed()).toMatchObject({ device: { name: "phone" }, how: "ticket" });
});

test("a remote device never sees an account email unless [remote] showEmail is on, and no log holds one", async () => {
  const owner = await setup({}, { account: async () => ({ email: EMAIL, plan: "max" }) });
  const phone = await paired(owner);
  const info = await ask(phone, { type: "core_info" });
  expect(info.profiles[0].account).toEqual({ plan: "max" });
  expect(JSON.stringify(phone.seen)).not.toContain(EMAIL);
  expect((await owner.request({ type: "core_info" })).profiles[0]!.account!.email).toBe(EMAIL);
  const files = readdirSync(fake!.data, { recursive: true })
    .map(String)
    .filter((f) => statSync(join(fake!.data, f)).isFile());
  for (const file of files) expect(readFileSync(join(fake!.data, file), "utf8")).not.toContain(EMAIL);
  expect(fake!.notes.join("\n")).not.toContain(EMAIL);
});

test("the core's key and the devices are stored readable by the owner alone", async () => {
  const owner = await setup();
  await paired(owner);
  for (const file of ["core-key.json", "devices.json"])
    expect(statSync(join(fake!.data, file)).mode & 0o777).toBe(0o600);
});

test("src/wire imports nothing from the core, the terminal client or Bun", () => {
  const root = join(import.meta.dir, "..", "src", "wire");
  for (const file of readdirSync(root)) {
    const text = readFileSync(join(root, file), "utf8").replace(/^\s*(\/\/|\*|\/\*\*).*$/gm, "");
    const imports = [...text.matchAll(/from "([^"]+)"/g)].map((m) => m[1]!);
    for (const name of imports)
      expect(name.startsWith("./") || name.startsWith("@noble/") || name === "../protocol.ts").toBe(true);
    expect(text).not.toMatch(/\bBun\.|\bBuffer\b|node:/);
  }
});
