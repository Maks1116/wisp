import { afterEach, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withoutEmails } from "../src/core/channel.ts";
import { remoteProblem } from "../src/core/config.ts";
import { DeviceStore } from "../src/core/devices.ts";
import { endpointProblem, pushService, readCapped } from "../src/core/push.ts";
import { vapidKey } from "../src/core/webpush.ts";
import type { Event } from "../src/protocol.ts";
import { toHex } from "../src/wire/bytes.ts";
import { generateKeyPair } from "../src/wire/noise.ts";
import { deviceId } from "../src/wire/pairing.ts";
import { hideEmails } from "../src/wire/text.ts";
import { browserSubscription, fakePushService, pushCore } from "./support/push.ts";

// No `expect(...).rejects` on a pending promise here: in one process it loses frames (kb/remote-tests.md).
let core: Awaited<ReturnType<typeof pushCore>> | undefined;
afterEach(async () => {
  await core?.stop();
  core = undefined;
});
const failing = (p: Promise<unknown>) =>
  p.then(
    () => new Error("it was not refused"),
    (e: unknown) => e,
  );
const temp = () => mkdtempSync(join(tmpdir(), "wisp-push-"));

test("the host check takes known services only, however the name is dressed", () => {
  const known = (url: string) => endpointProblem(url) === undefined;
  expect(known("https://FCM.GoogleAPIs.com/fcm/send/x")).toBe(true);
  expect(known("https://wns2-par02p.notify.windows.com/w/?token=x")).toBe(true);
  for (const url of [
    "https://fcm.googleapis.com./x",
    "https://user:pw@fcm.googleapis.com/x",
    "https://fcm.googleapis.com@evil.example.org/x",
    "https://[::1]/x",
    "https://142.250.0.1/x",
    "https://fcm.googleapis.cöm/x",
    "https://fcm.googleаpis.com/x",
    "https://evil.notify.windows.com.example/x",
    "https://notify.windows.com/x",
    "https://evilnotify.windows.com/x",
  ])
    expect(known(url)).toBe(false);
  expect(endpointProblem("https://push.example.org/x", ["PUSH.Example.org"])).toBeUndefined();
});

test("pushHosts takes names only, lowercased, and never an address", () => {
  for (const ok of [["push.example.org"], [".example.net"], ["xn--bcher-kva.example"]])
    expect(remoteProblem("pushHosts", ok)).toBeUndefined();
  for (const bad of [
    ["1.2.3.4"],
    [".1.2"],
    ["123.456"],
    ["[::1]"],
    ["push.example.org:443"],
    ["https://push.example.org"],
    "push.example.org",
  ])
    expect(remoteProblem("pushHosts", bad)).toBeString();
});

test("a key file others can read, or one that holds no key, stops push and is never replaced", async () => {
  const dir = temp();
  const path = join(dir, "push-key.json");
  await vapidKey(dir);
  const original = readFileSync(path, "utf8");
  chmodSync(path, 0o644);
  expect(await failing(vapidKey(dir))).toMatchObject({ message: expect.stringContaining("can be read by others") });
  expect(readFileSync(path, "utf8")).toBe(original);
  chmodSync(path, 0o600);
  writeFileSync(path, '{"publicKey":"nope"}');
  expect(await failing(vapidKey(dir))).toMatchObject({ message: expect.stringContaining("does not hold a push key") });
  expect(readFileSync(path, "utf8")).toBe('{"publicKey":"nope"}');
});

test("push state in the device list that is not one is dropped, and the device still loads", () => {
  const dir = temp();
  const key = generateKeyPair().publicKey;
  const base = { id: deviceId(key), key: toHex(key), name: "phone", added: 1, approver: false };
  const good = { endpoint: "https://fcm.googleapis.com/x", p256dh: "a", auth: "b", added: 1 };
  for (const [push, subs] of [
    ["nonsense", 0],
    [{ subs: "x" }, 0],
    [{ subs: [good, { endpoint: 3 }, null] }, 1],
    [{ subs: [good], kinds: { needs_you: "yes", completed: false } }, 1],
  ] as const) {
    writeFileSync(join(dir, "devices.json"), JSON.stringify({ devices: [{ ...base, push }] }), { mode: 0o600 });
    const store = new DeviceStore(dir);
    expect(store.list().map((d) => d.name)).toEqual(["phone"]);
    expect(store.push(base.id)!.subs).toHaveLength(subs);
    expect(JSON.stringify(store.list())).not.toContain("fcm");
  }
  expect(new DeviceStore(dir).push(base.id)!.kinds).toEqual({ completed: false });
});

test("push_kinds takes the four kinds as booleans only, nothing from an object's prototype", async () => {
  core = await pushCore();
  const d = await core.phone();
  for (const kinds of [
    { constructor: true },
    { toString: false },
    { hasOwnProperty: true },
    { needs_you: "yes" },
    { other: true },
  ])
    expect(await failing(core.ask(d, { type: "push_kinds", kinds: JSON.parse(JSON.stringify(kinds)) }))).toMatchObject({
      code: "bad_request",
    });
  expect(
    await failing(core.ask(d, { type: "push_kinds", kinds: JSON.parse('{"__proto__":{"needs_you":false}}') })),
  ).toMatchObject({ code: "bad_request" });
  expect((await core.ask(d, { type: "push_kinds", kinds: { needs_you: false } })).kinds).toEqual({
    needs_you: false,
    completed: true,
    failed: true,
    limits: true,
  });
});

test("every push request from the core's own machine is refused", async () => {
  core = await pushCore();
  const sub = (await browserSubscription(core.service.endpoint("x"))).json;
  for (const body of [
    { type: "push_info" },
    { type: "push_subscribe", subscription: sub },
    { type: "push_unsubscribe" },
    { type: "push_kinds", kinds: {} },
    { type: "push_test" },
  ])
    expect(await failing(core.ask(core.owner, body))).toMatchObject({ code: "forbidden" });
});

test("a 404 removes the subscription as a 410 does", async () => {
  core = await pushCore();
  const d = await core.phone();
  await core.subscribed(d, "s404");
  core.service.state.status = 404;
  expect(await core.ask(d, { type: "push_test" })).toEqual({ type: "push_tested", delivered: 0, failed: 1 });
  expect((await core.ask(d, { type: "push_info" })).endpoints).toEqual([]);
});

test("an answer is read only up to its cap, and the rest is left unread", async () => {
  let pulled = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulled++;
      controller.enqueue(new Uint8Array(1024).fill(65));
      if (pulled > 10_000) controller.close();
    },
  });
  const text = await readCapped(new Response(body), 4096);
  expect(text.length).toBe(4096);
  expect(pulled).toBeLessThan(10);
});

test("once stopped, nothing more is marked or sent", async () => {
  const service = fakePushService();
  const sub = await browserSubscription(service.endpoint("after-stop"));
  const push = {
    subs: [{ endpoint: sub.json.endpoint, p256dh: sub.json.keys.p256dh, auth: sub.json.keys.auth, added: 1 }],
  };
  const store = { pushing: () => [{ id: "d", push }], push: () => push, setPush: () => true } as unknown as DeviceStore;
  const s = pushService({
    data: temp(),
    store: () => store,
    coreKey: () => new Uint8Array(32),
    config: () => ({ listen: "127.0.0.1:0", pushContact: "https://x.example" }),
    note: () => {},
    attached: () => false,
    timing: { coalesceMs: 30 },
    testHosts: [service.host],
  });
  const session = { id: "s1", describe: () => ({ cwd: "/tmp/x" }) };
  const ended = { type: "turn_ended", reason: "completed", agent: "a1" } as unknown as Event;
  s.event(session, ended);
  s.stop();
  s.event(session, ended);
  s.limit(session);
  await Bun.sleep(200);
  expect(service.received).toEqual([]);
  service.stop();
});

test("an address in a backend's message is hidden from the log, and from devices unless emails are allowed", () => {
  expect(hideEmails("API error for owner.name+x@example.co.uk: quota (see <a@b.io>)")).toBe(
    "API error for (an email): quota (see <(an email)>)",
  );
  expect(hideEmails("no address here @ all, a@b")).toBe("no address here @ all, a@b");
  const event = {
    type: "event",
    session: "s",
    event: {
      type: "turn_ended",
      agent: "a1",
      reason: "failed",
      message: "denied for me@example.org",
      seq: 1,
      at: 1,
      by: { kind: "core" },
    },
  } as const;
  expect(JSON.stringify(withoutEmails(event as never))).not.toContain("me@example.org");
  expect(withoutEmails({ type: "pong" })).toEqual({ type: "pong" });
  expect(
    withoutEmails({ type: "introduced", by: "me@example.org's phone", cores: [{ name: "a@b.io", key: "k" }] }),
  ).toEqual({ type: "introduced", by: "(an email)'s phone", cores: [{ name: "(an email)", key: "k" }] });
});

test("names from a peer or the command line never match what an object inherits", async () => {
  core = await pushCore();
  const id = (await core.ask(core.owner, { type: "create_session", cwd: core.dir.path })).session.id;
  for (const mime of ["constructor", "toString", "__proto__"])
    expect(
      await failing(
        core.ask(core.owner, { type: "prompt", session: id, text: "hello", images: [{ mime, data: "AAAA" }] }),
      ),
    ).toMatchObject({ code: "bad_request" });
  const cli = Bun.spawnSync(["bun", "src/main.ts", "relay", "--limit", "constructor=1"], {
    stderr: "pipe",
    env: { ...process.env },
  });
  expect(cli.exitCode).toBe(2);
});
