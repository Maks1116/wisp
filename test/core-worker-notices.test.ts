import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { remoteLayer } from "../src/core/remote.ts";
import type { CoreMessage, RequestBody } from "../src/protocol.ts";
import { deviceId } from "../src/wire/pairing.ts";
import { type FakeCore, startFake, tempDir, type Watched } from "./support/harness.ts";
import { type Device, device } from "./support/remote.ts";

let dir: ReturnType<typeof tempDir>;
let fake: FakeCore | undefined;
const open: Device[] = [];

afterEach(async () => {
  for (const d of open.splice(0)) d.close();
  await fake?.core.stop();
  fake = undefined;
  dir[Symbol.dispose]();
});

const GRACE = 300;
const ask = (c: Watched | Device, body: RequestBody) => c.request(body) as Promise<any>;
const notices = (seen: readonly { type: string }[]): Record<string, unknown>[] =>
  seen.filter((m) => m.type === "worker_joined" || m.type === "worker_left");

async function setup() {
  dir = tempDir();
  fake = await startFake(join(dir.path, "core"), {
    remote: { listen: "127.0.0.1:0" },
    remoteLayer: remoteLayer({ handshakeMs: 300 }),
    workerGraceMs: GRACE,
  });
  return fake.client();
}

async function paired(
  owner: Watched,
  name: string,
  flags: { approver?: boolean; worker?: boolean },
  keyPair?: Device["keyPair"],
): Promise<Device> {
  const { ticket } = await ask(owner, {
    type: "create_ticket",
    approver: flags.approver ?? false,
    ...(flags.worker ? { worker: true } : {}),
  });
  const d = await device({ ticket, name }, keyPair);
  open.push(d);
  await d.next((m) => m.type === "welcome");
  return d;
}

/** The same device on a new link, as a worker that redialled. */
async function again(d: Device, owner: Watched): Promise<Device> {
  const url = `ws://${(await ask(owner, { type: "core_info" })).remote.address}/`;
  const next = await device({ url, coreKey: d.coreKey }, d.keyPair);
  open.push(next);
  await next.next((m) => m.type === "welcome");
  return next;
}

test("a worker joining is told to the owner, approvers and its own device, once per pairing as first, and its leaving after the grace", async () => {
  const owner = await setup();
  const approver = await paired(owner, "phone", { approver: true });
  const bystander = await paired(owner, "tablet", {});
  const box = await paired(owner, "box", { worker: true });
  const id = deviceId(box.keyPair.publicKey);
  await ask(box, { type: "offer_worker", name: "box", os: "win32", root: "C:\\proj" });
  const joined = { type: "worker_joined", name: "box", os: "win32", root: "C:\\proj", device: id, first: true };
  await until(() => notices(owner.statuses).length === 1);
  expect(notices(owner.statuses)).toEqual([joined]);
  expect(notices(await settled(approver))).toEqual([joined]);
  expect(notices(await settled(box))).toEqual([joined]);
  expect(notices(await settled(bystander))).toEqual([]);

  // A blip: back within the grace with the same folder says nothing either way.
  box.close();
  const back = await again(box, owner);
  await ask(back, { type: "offer_worker", name: "box", os: "win32", root: "C:\\proj" });
  await Bun.sleep(GRACE * 2);
  expect(notices(owner.statuses)).toEqual([joined]);

  // Another folder later is news again, no longer first. Gone past the grace, it has left.
  back.close();
  await Bun.sleep(GRACE * 2);
  expect(notices(owner.statuses).at(-1)).toEqual({ type: "worker_left", name: "box", device: id });
  const third = await again(box, owner);
  await ask(third, { type: "offer_worker", name: "box", os: "win32", root: "D:\\other" });
  await until(() => notices(owner.statuses).length === 3);
  expect(notices(owner.statuses).at(-1)).toEqual({ ...joined, root: "D:\\other", first: false });
  expect(notices(await settled(bystander))).toEqual([]);
});

async function settled(d: Device): Promise<CoreMessage[]> {
  await Bun.sleep(50);
  return d.seen;
}

async function until(check: () => boolean, ms = 3000) {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await Bun.sleep(10);
  expect(check()).toBe(true);
}
