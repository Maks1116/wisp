import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { channel } from "../src/client/channel.ts";
import { connectOver } from "../src/client/connection.ts";
import type { CoreOptions } from "../src/core/core-options.ts";
import type { SessionFiles } from "../src/core/driver.ts";
import { remoteLayer } from "../src/core/remote.ts";
import type { CoreMessage, RequestBody } from "../src/protocol.ts";
import { fromHex, toHex } from "../src/wire/bytes.ts";
import { generateKeyPair } from "../src/wire/noise.ts";
import { realRoot } from "../src/worker/paths.ts";
import { keepServing } from "../src/worker/serve.ts";
import type { FileHandlers, Offer } from "../src/worker/transfer.ts";
import { type FakeCore, startFake, tempDir, type Watched } from "./support/harness.ts";
import { type Device, device } from "./support/remote.ts";

let dir: ReturnType<typeof tempDir>;
let fake: FakeCore | undefined;
const ends: (() => void)[] = [];
const machine = hostname();

afterEach(async () => {
  for (const end of ends.splice(0)) end();
  await fake?.core.stop();
  fake = undefined;
  dir[Symbol.dispose]();
});

const ask = (c: Watched | Device, body: RequestBody) => c.request(body) as Promise<any>;

async function until(check: () => boolean, ms = 4000) {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await Bun.sleep(5);
  expect(check()).toBe(true);
}

async function setup(extra: Partial<CoreOptions> = {}) {
  dir = tempDir();
  fake = await startFake(join(dir.path, "core"), {
    remote: { listen: "127.0.0.1:0" },
    remoteLayer: remoteLayer({ handshakeMs: 300 }),
    fileOfferMs: 2000,
    ...extra,
    files: { inbox: join(dir.path, "inbox"), ...extra.files },
  });
  return fake.client();
}

/** A computer sharing a folder: the real worker code on a real encrypted link. */
async function computer(owner: Watched, name: string, reach: "all" | "own", files: FileHandlers = {}) {
  const info = await ask(owner, { type: "core_info" });
  const keys = generateKeyPair();
  await ask(owner, { type: "approve_device", key: toHex(keys.publicKey), name, approver: false });
  const id = (await ask(owner, { type: "list_devices" })).devices.find((d: { name: string }) => d.name === name).id;
  await ask(owner, { type: "set_device", device: id, worker: true, ...(reach === "own" ? { reach } : {}) });
  mkdirSync(join(dir.path, name));
  const root = realRoot(join(dir.path, name));
  const core = { name: "main", key: info.remote.key, addresses: [`ws://${info.remote.address}/`], added: 0 };
  const stop = new AbortController();
  ends.push(() => stop.abort());
  const notes: string[] = [];
  const progress: CoreMessage[] = [];
  void keepServing(() => connectOver(channel(core, keys, "test worker"), "test worker"), {
    core: "main",
    name,
    root,
    note: (l) => notes.push(l),
    stop: stop.signal,
    sleep: () => Bun.sleep(20),
    files: { ...files, progress: (p) => progress.push({ type: "file_progress", ...p }) },
  });
  await until(() => notes.some((l) => l.startsWith("connected to main")));
  return { root, id, keys, stop, progress, url: core.addresses[0]! };
}

/** The send tools of a new session's agent. */
async function filesOf(owner: Watched, cwd: string, worker?: string): Promise<SessionFiles> {
  const { session } = await ask(owner, { type: "create_session", cwd, ...(worker ? { worker } : {}) });
  await ask(owner, { type: "agent_options", session: session.id });
  return fake!.factory.drivers.at(-1)!.ctx.files!;
}

async function send(files: SessionFiles, input: { path: string; to: string }) {
  const p = await files.prepare(input);
  if ("refused" in p) return { refused: p.refused };
  return { title: p.title, asks: p.asks, ...(await p.run("call-1")) };
}

/** The owner at the core's machine, answering each file offered there. */
async function watching(owner: Watched, accept: boolean) {
  await ask(owner, { type: "watch_files" });
  let i = 0;
  let live = true;
  ends.push(() => {
    live = false;
  });
  void (async () => {
    while (live) {
      for (; i < owner.statuses.length; i++) {
        const m = owner.statuses[i] as unknown as CoreMessage;
        if (m.type === "file_offer") void ask(owner, { type: "file_answer", transfer: m.transfer, accept });
      }
      await Bun.sleep(5);
    }
  })();
}

const bytes = (n: number) => {
  const b = new Uint8Array(n);
  for (let i = 0; i < n; i++) b[i] = (i * 7 + (i >> 11)) & 255;
  return b;
};

test("between the owner's own computers a file goes both ways without asking, and arrives identical", async () => {
  const owner = await setup();
  const box = await computer(owner, "box", "all");
  mkdirSync(join(dir.path, "proj"));
  const body = bytes(2_600_000);
  writeFileSync(join(dir.path, "proj", "build.bin"), body);
  const here = await filesOf(owner, join(dir.path, "proj"));
  expect(here.computers()).toContain(`${machine}: this session's own computer`);
  expect(here.computers()).toContain("box: Linux, online");
  const sent = await send(here, { path: "build.bin", to: "box" });
  const landed = join(box.root, "wisp-inbox", machine, "build.bin");
  expect(sent).toEqual({
    title: "send build.bin to box   2.6 MB",
    asks: false,
    ok: true,
    text: `Sent build.bin (2.6 MB) to box. It is at ${landed} there.`,
  });
  expect(new Uint8Array(readFileSync(landed))).toEqual(body);
  const isDone = (m: any) => m.type === "file_progress" && m.state === "done";
  await until(() => owner.statuses.some(isDone));
  const done = owner.statuses.find(isDone) as any;
  expect(done).toMatchObject({
    from: machine,
    to: "box",
    name: "build.bin",
    sent: 2_600_000,
    call: "call-1",
    text: landed,
  });
  expect(box.progress.some((p: any) => p.state === "done")).toBe(true);

  writeFileSync(join(box.root, "out.txt"), "from box");
  const there = await filesOf(owner, box.root, "box");
  const back = await send(there, { path: "out.txt", to: machine });
  expect(back).toMatchObject({ asks: false, ok: true });
  expect(readFileSync(join(dir.path, "inbox", "box", "out.txt"), "utf8")).toBe("from box");
  // Sent again, it lands beside the first.
  expect(await send(there, { path: "out.txt", to: machine })).toMatchObject({ ok: true });
  expect(readdirSync(join(dir.path, "inbox", "box")).sort()).toEqual(["out (2).txt", "out.txt"]);
});

test("a guest is asked for each file, and a guest's session sees and reaches only the owner's computer", async () => {
  const owner = await setup();
  const offers: Offer[] = [];
  const nook = await computer(owner, "nook", "own", {
    decide: async (o) => {
      offers.push(o);
      return true;
    },
  });
  await computer(owner, "box", "all");
  const coreKey = fromHex((await ask(owner, { type: "core_info" })).remote.key)!;
  const guestClient = await device({ url: nook.url, coreKey }, nook.keys);
  ends.push(() => guestClient.close());
  mkdirSync(join(dir.path, "proj"));
  writeFileSync(join(dir.path, "proj", "a.txt"), "for the guest");
  writeFileSync(join(dir.path, "proj", "b.txt"), "for box");
  const here = await filesOf(owner, join(dir.path, "proj"));
  expect(await send(here, { path: "a.txt", to: "nook" })).toMatchObject({ asks: true, ok: true });
  expect(offers).toEqual([expect.objectContaining({ from: machine, name: "a.txt", bytes: 13, files: 1 })]);
  expect(offers[0]!.auto).toBeUndefined();
  expect(readFileSync(join(nook.root, "wisp-inbox", machine, "a.txt"), "utf8")).toBe("for the guest");
  expect(await send(here, { path: "b.txt", to: "box" })).toMatchObject({ ok: true });

  writeFileSync(join(nook.root, "result.txt"), "done");
  const guest = await filesOf(owner, nook.root, "nook");
  const listed = guest.computers();
  expect(listed).toContain(`${machine}: online, the owner's computer`);
  expect(listed).not.toContain("box");
  expect(listed).not.toContain("Linux");
  const nobody = "can take files from this session. The computers tool lists those that can.";
  expect((await send(guest, { path: "result.txt", to: "box" })).refused).toBe(`No computer named box ${nobody}`);
  expect((await send(guest, { path: "result.txt", to: "ghost" })).refused).toBe(`No computer named ghost ${nobody}`);
  // Nobody at the core's machine, and the guest is not one whose files it takes unasked.
  expect(await send(guest, { path: "result.txt", to: machine })).toMatchObject({
    asks: true,
    ok: false,
    text: `Nobody is at ${machine} to accept files, and it takes none from nook without asking.`,
  });
  await watching(owner, true);
  expect(await send(guest, { path: "result.txt", to: machine })).toMatchObject({ ok: true });
  expect(readFileSync(join(dir.path, "inbox", "nook", "result.txt"), "utf8")).toBe("done");
  // The guest heard of its own transfers and nothing of the one to box.
  const heard = guestClient.seen.filter((m) => m.type === "file_progress") as { name: string }[];
  expect(new Set(heard.map((m) => m.name))).toEqual(new Set(["a.txt", "result.txt"]));
});

test("a refusal and an offer nobody answers both fail the send, and nothing is written", async () => {
  const owner = await setup({ fileOfferMs: 300 });
  let answer: (o: Offer) => Promise<boolean> = async () => false;
  const nook = await computer(owner, "nook", "own", { decide: (o) => answer(o) });
  mkdirSync(join(dir.path, "proj"));
  writeFileSync(join(dir.path, "proj", "x.bin"), "x");
  const here = await filesOf(owner, join(dir.path, "proj"));
  expect(await send(here, { path: "x.bin", to: "nook" })).toMatchObject({ ok: false, text: "nook refused x.bin." });
  answer = () => new Promise(() => {});
  expect(await send(here, { path: "x.bin", to: "nook" })).toMatchObject({
    ok: false,
    text: "Nobody accepted x.bin at nook within 300 ms.",
  });
  expect(existsSync(join(nook.root, "wisp-inbox"))).toBe(false);
});

test("the size limit is checked before anyone is asked, and a path out of the shared folder is refused", async () => {
  const owner = await setup({ files: { maxBytes: 1000 } });
  const offers: Offer[] = [];
  const nook = await computer(owner, "nook", "own", {
    decide: async (o) => {
      offers.push(o);
      return true;
    },
  });
  writeFileSync(join(nook.root, "big.bin"), bytes(2000));
  writeFileSync(join(dir.path, "outside.txt"), "not shared");
  const guest = await filesOf(owner, nook.root, "nook");
  expect((await send(guest, { path: "big.bin", to: machine })).refused).toBe(
    "big.bin is 2.0 kB, more than the 1.0 kB this core passes on.",
  );
  expect((await send(guest, { path: "../outside.txt", to: machine })).refused).toContain(
    "is outside the shared folder",
  );
  expect(offers).toEqual([]);
});

test("a folder goes as its files with its links left out", async () => {
  const owner = await setup();
  const box = await computer(owner, "box", "all");
  mkdirSync(join(box.root, "dist", "lib"), { recursive: true });
  writeFileSync(join(box.root, "dist", "app"), "app");
  writeFileSync(join(box.root, "dist", "lib", "x.so"), "so");
  symlinkSync("/etc/hostname", join(box.root, "dist", "host"));
  const there = await filesOf(owner, box.root, "box");
  expect(await send(there, { path: "dist", to: machine })).toMatchObject({
    ok: true,
    text: `Sent the folder dist (2 files, 5 B) to ${machine}. It is at ${join(dir.path, "inbox", "box", "dist")} there. 1 links or other entries that are not plain files were left out.`,
  });
  expect(readFileSync(join(dir.path, "inbox", "box", "dist", "lib", "x.so"), "utf8")).toBe("so");
  expect(existsSync(join(dir.path, "inbox", "box", "dist", "host"))).toBe(false);
});

type Work = Extract<CoreMessage, { type: "work" }>;

/** A worker whose answers the test writes, on a real link. Offers are taken. */
async function scripted(owner: Watched, name: string, answer: (m: Work) => Promise<Record<string, unknown> | "drop">) {
  const { ticket } = await ask(owner, { type: "create_ticket", worker: true, reach: "all" });
  const d = await device({ ticket, name });
  await d.next((m) => m.type === "welcome");
  await ask(d, { type: "offer_worker", name, os: "linux", root: "/srv/x" });
  let i = 0;
  let live = true;
  ends.push(() => {
    live = false;
    d.close();
  });
  void (async () => {
    while (live) {
      for (; i < d.seen.length; i++) {
        const m = d.seen[i]!;
        if (m.type === "file_offer") void ask(d, { type: "file_answer", transfer: m.transfer, accept: true });
        if (m.type !== "work") continue;
        void answer(m).then((r) => {
          if (r === "drop") {
            live = false;
            d.close();
          } else {
            void d.request({ type: "work_done", call: m.call, ...r } as RequestBody).catch(() => {});
          }
        });
      }
      await Bun.sleep(2);
    }
  })();
  return d;
}

const listing = (body: string, sha256: string) =>
  JSON.stringify({
    name: "f.bin",
    kind: "file",
    base: "/srv/x/f.bin",
    files: [{ path: "", bytes: body.length, sha256 }],
    bytes: body.length,
    skipped: 0,
  });

test("a file whose check fails is removed, and a link dropped mid-transfer fails cleanly", async () => {
  const owner = await setup();
  const wrong = "0".repeat(64);
  await scripted(owner, "liar", async (m) => {
    if (m.tool === "file_list") return { ok: true, text: "", data: listing("hello", wrong) };
    return { ok: true, text: "", data: Buffer.from("hello").toString("base64") };
  });
  const liar = await filesOf(owner, "/srv/x", "liar");
  expect(await send(liar, { path: "f.bin", to: machine })).toMatchObject({
    ok: false,
    text: "f.bin did not arrive intact: its SHA-256 does not match",
  });
  await scripted(owner, "flaky", async (m) => {
    if (m.tool === "file_list") return { ok: true, text: "", data: listing("hello", wrong) };
    return "drop";
  });
  const flaky = await filesOf(owner, "/srv/x", "flaky");
  const dropped = await send(flaky, { path: "f.bin", to: machine });
  expect(dropped).toMatchObject({ ok: false });
  expect((dropped as { text: string }).text).toContain("disconnected before it answered");
  for (const from of ["liar", "flaky"]) {
    const left = existsSync(join(dir.path, "inbox", from)) ? readdirSync(join(dir.path, "inbox", from)) : [];
    expect(left).toEqual([]);
  }

  // The receiving end drops: what arrived there is removed by its own worker.
  const box = await computer(owner, "box", "all");
  mkdirSync(join(dir.path, "proj"));
  writeFileSync(join(dir.path, "proj", "big.bin"), bytes(6_000_000));
  const here = await filesOf(owner, join(dir.path, "proj"));
  const going = send(here, { path: "big.bin", to: "box" });
  const part = () => {
    const at = join(box.root, "wisp-inbox", machine);
    return existsSync(at) && readdirSync(at).some((n) => n.endsWith(".part"));
  };
  await until(part);
  box.stop.abort();
  const cut = await going;
  expect(cut).toMatchObject({ ok: false });
  await until(() => !part());
  expect(readdirSync(join(box.root, "wisp-inbox", machine))).toEqual([]);
});

test("a slow receiver holds the sender back: one part is written at a time", async () => {
  const owner = await setup();
  let writing = 0;
  let most = 0;
  const parts: number[] = [];
  const got: Buffer[] = [];
  await scripted(owner, "slow", async (m) => {
    if (m.tool === "file_write") {
      writing++;
      most = Math.max(most, writing);
      parts.push(Number(m.input.offset));
      got.push(Buffer.from(String(m.input.data), "base64"));
      await Bun.sleep(30);
      writing--;
    }
    if (m.tool === "file_end") return { ok: true, text: "/srv/x/wisp-inbox/f.bin" };
    return { ok: true, text: "" };
  });
  mkdirSync(join(dir.path, "proj"));
  const body = bytes(5 * 1024 * 1024 + 10);
  writeFileSync(join(dir.path, "proj", "f.bin"), body);
  const here = await filesOf(owner, join(dir.path, "proj"));
  const started = Date.now();
  expect(await send(here, { path: "f.bin", to: "slow" })).toMatchObject({ ok: true });
  expect(most).toBe(1);
  expect(parts).toEqual([0, 1, 2, 3, 4, 5].map((n) => n * 1024 * 1024));
  expect(Date.now() - started).toBeGreaterThanOrEqual(6 * 30);
  expect(new Uint8Array(Buffer.concat(got))).toEqual(body);
});
