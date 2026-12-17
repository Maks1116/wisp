import { afterEach, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { sendCli } from "../src/client/send-cli.ts";
import { fromHex } from "../src/wire/bytes.ts";
import type { Offer } from "../src/worker/transfer.ts";
import { ask, Rig, until } from "./support/computers.ts";
import { device } from "./support/remote.ts";

// A file a person sends with /send or wisp send (kb/send-command.md).

let rig: Rig;
const machine = hostname();

afterEach(() => rig.stop());

const why = (p: Promise<unknown>) =>
  p.then(
    () => "no error",
    (e: { code?: string; message?: string }) => `${e.code}: ${e.message}`,
  );

test("from the core's machine a typed send asks nobody there, and the guest's computer accepts it", async () => {
  rig = new Rig();
  const owner = await rig.start();
  const offers: Offer[] = [];
  const nook = await rig.computer(owner, "nook", "own", {
    decide: async (o) => {
      offers.push(o);
      return true;
    },
  });
  await rig.computer(owner, "box", "all");
  mkdirSync(join(rig.dir.path, "proj"));
  const path = join(rig.dir.path, "proj", "notes.txt");
  writeFileSync(path, "hello nook");
  expect(await why(ask(owner, { type: "send_file", path }))).toBe("bad_request: name a computer: nook, box");
  expect(await why(ask(owner, { type: "send_file", path: "notes.txt", to: "nook" }))).toBe(
    "bad_request: a path from / on this computer",
  );
  const sending = await ask(owner, { type: "send_file", path, to: "nook" });
  expect(sending).toMatchObject({ type: "sending", name: "notes.txt" });
  const done = (m: any) => m.type === "file_progress" && m.transfer === sending.transfer && m.state === "done";
  await until(() => owner.statuses.some(done));
  expect(offers.map((o) => o.name)).toEqual(["notes.txt"]);
  expect(readFileSync(join(nook.root, "wisp-inbox", machine, "notes.txt"), "utf8")).toBe("hello nook");
  expect((owner.statuses.find(done) as any).session).toBeUndefined();
});

test("a guest sends from the folder it lends to the owner only, and a device lending nothing sends nothing", async () => {
  rig = new Rig();
  const owner = await rig.start();
  const nook = await rig.computer(owner, "nook", "own");
  await rig.computer(owner, "box", "all");
  const coreKey = fromHex((await ask(owner, { type: "core_info" })).remote.key)!;
  const guest = await device({ url: nook.url, coreKey }, nook.keys);
  rig.ends.push(() => guest.close());
  writeFileSync(join(nook.root, "result.txt"), "done");
  const path = join(nook.root, "result.txt");
  expect(await why(guest.request({ type: "send_file", path, to: "box" }))).toBe(
    `bad_request: no computer box: ${machine} can take it`,
  );
  await rig.watching(owner, true);
  const sending = (await guest.request({ type: "send_file", path })) as { transfer: string };
  const done = (m: any) => m.type === "file_progress" && m.transfer === sending.transfer && m.state === "done";
  await until(() => guest.seen.some(done));
  expect(readFileSync(join(rig.dir.path, "inbox", "nook", "result.txt"), "utf8")).toBe("done");
  // Outside the folders it lends, nothing is read.
  expect(await why(guest.request({ type: "send_file", path: "/etc/hostname" }))).toStartWith("bad_request:");
  const { ticket } = await ask(owner, { type: "create_ticket" });
  const phone = await device({ ticket, name: "phone" });
  rig.ends.push(() => phone.close());
  await phone.next((m) => m.type === "welcome");
  expect(await why(phone.request({ type: "send_file", path: "/x", to: "box" }))).toBe(
    "bad_request: this computer lends no folder now, so nothing here can be sent",
  );
});

test("wisp send waits for the file to arrive and says where", async () => {
  rig = new Rig();
  const owner = await rig.start();
  const box = await rig.computer(owner, "box", "all");
  mkdirSync(join(rig.dir.path, "proj"));
  writeFileSync(join(rig.dir.path, "proj", "a.txt"), "x");
  const said: string[] = [];
  const io = { out: (l: string) => said.push(l), cwd: join(rig.dir.path, "proj"), socket: rig.fake.socket };
  expect(await sendCli(["a.txt", "--to", "box"], io)).toBe(0);
  const landed = join(box.root, "wisp-inbox", machine, "a.txt");
  expect(said).toEqual(["sending a.txt", `a.txt reached box: ${landed}`]);
  expect(await sendCli(["missing.txt"], io)).toBe(1);
  expect(said.at(-1)).toStartWith("wisp send: no file or folder");
  expect(await sendCli([], io)).toBe(2);
});
