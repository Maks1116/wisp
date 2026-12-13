import { afterEach, expect, test } from "bun:test";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { remoteLayer } from "../src/core/remote.ts";
import type { RequestBody } from "../src/protocol.ts";
import { fromBase64Url } from "../src/wire/bytes.ts";
import { type FakeCore, startFake, tempDir, type Watched } from "./support/harness.ts";
import { browserSubscription, fakePushService, vapidClaims } from "./support/push.ts";
import { type Device, device } from "./support/remote.ts";

// No `expect(...).rejects` on a pending promise here: in one process it loses frames (kb/remote-tests.md).
let dir: ReturnType<typeof tempDir>;
let fake: FakeCore | undefined;
let service: ReturnType<typeof fakePushService>;
const open: Device[] = [];

afterEach(async () => {
  for (const d of open.splice(0)) d.close();
  await fake?.core.stop();
  fake = undefined;
  service.stop();
  dir[Symbol.dispose]();
});

const ask = (c: Watched | Device, body: RequestBody) => c.request(body) as Promise<any>;
const failing = (p: Promise<unknown>) =>
  p.then(
    () => new Error("it was not refused"),
    (e: unknown) => e,
  );
const CONTACT = "https://wisp.example.org";

async function until(check: () => boolean, ms = 5000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out");
    await Bun.sleep(10);
  }
}

/** A core with a listener and a push contact, a fake push service it may post to, and its owner. */
async function setup(
  remote: Record<string, unknown> = { pushContact: CONTACT },
  extra: Parameters<typeof startFake>[1] = {},
  timeoutMs = 10_000,
) {
  dir = tempDir();
  service = fakePushService();
  fake = await startFake(join(dir.path, "core"), {
    remote: { listen: "127.0.0.1:0", ...remote },
    remoteLayer: remoteLayer({ pushTiming: { coalesceMs: 150, timeoutMs }, pushTestHosts: [service.host] }),
    ...extra,
  });
  const owner = await fake.client();
  const url = `ws://${(await ask(owner, { type: "core_info" })).remote.address}/`;
  return { owner, url };
}

async function phone(owner: Watched, url: string, name = "phone") {
  const d = await device({ ticket: (await ask(owner, { type: "create_ticket" })).ticket, name, url });
  open.push(d);
  await d.next((m) => m.type === "welcome");
  return d;
}

/** A device subscribed under a secret path of the fake service. */
async function subscribed(d: Device, secret: string) {
  const sub = await browserSubscription(service.endpoint(secret));
  await ask(d, { type: "push_subscribe", subscription: sub.json });
  return sub;
}

async function session(owner: Watched, title?: string) {
  const { session } = await ask(owner, { type: "create_session", cwd: dir.path, ...(title ? { title } : {}) });
  return session.id as string;
}

test("a device gets the core's VAPID key, a test push reaches the service sealed to its subscription, and the token names the contact", async () => {
  const { owner, url } = await setup();
  const d = await phone(owner, url);
  const info = await ask(d, { type: "push_info" });
  expect(info).toMatchObject({
    type: "push_info",
    available: true,
    kinds: { needs_you: true, completed: true, failed: true, limits: true },
    endpoints: [],
  });
  expect(fromBase64Url(info.publicKey)!.length).toBe(65);
  const sub = await subscribed(d, "secret-path-1");
  expect(await ask(d, { type: "push_test" })).toEqual({ type: "push_tested", delivered: 1, failed: 0 });
  const [got] = service.received;
  expect(got!.path).toBe("/push/secret-path-1");
  expect(got!.headers["content-encoding"]).toBe("aes128gcm");
  expect(got!.headers.ttl).toBe("60");
  expect(got!.headers.topic).toMatch(/^[0-9a-f]{32}$/);
  expect(vapidClaims(got!.headers.authorization!)).toMatchObject({
    aud: `http://${service.host}`,
    sub: CONTACT,
    k: info.publicKey,
  });
  const core = (await ask(owner, { type: "core_info" })).remote.key.slice(0, 8);
  expect(await sub.open(got!.body)).toEqual({ v: 1, kind: "test", title: "test", core, tag: `wisp-${core}-test` });
});

test("push is for a device about itself: the local client is refused, and without a contact it is unavailable with a reason", async () => {
  const { owner, url } = await setup({});
  expect(await failing(ask(owner, { type: "push_info" }))).toMatchObject({
    code: "forbidden",
    message: "push is for a paired device, about itself",
  });
  const d = await phone(owner, url);
  expect(await ask(d, { type: "push_info" })).toMatchObject({
    available: false,
    reason: expect.stringContaining("[remote] pushContact"),
  });
  expect(await failing(ask(d, { type: "push_test" }))).toMatchObject({ code: "unsupported" });
});

test("only https endpoints of known push services are taken, and a device cannot touch another's subscription", async () => {
  const { owner, url } = await setup();
  const a = await phone(owner, url, "a");
  const b = await phone(owner, url, "b");
  const keys = (await browserSubscription("https://x")).json.keys;
  for (const [endpoint, message] of [
    ["http://fcm.googleapis.com/fcm/send/abc", "a push endpoint must be an https:// address"],
    [
      "https://evil.example.org/push/abc",
      "evil.example.org is not a known push service: add it to [remote] pushHosts only if you trust it",
    ],
    [
      "https://fcm.googleapis.com.evil.org/x",
      "fcm.googleapis.com.evil.org is not a known push service: add it to [remote] pushHosts only if you trust it",
    ],
    [
      "https://fcm.googleapis.com:8443/x",
      "fcm.googleapis.com is not a known push service: add it to [remote] pushHosts only if you trust it",
    ],
  ] as const)
    expect(await failing(ask(a, { type: "push_subscribe", subscription: { endpoint, keys } }))).toMatchObject({
      code: "bad_request",
      message,
    });
  expect(
    await ask(a, {
      type: "push_subscribe",
      subscription: { endpoint: "https://wns2-par02p.notify.windows.com/w/?token=x", keys },
    }),
  ).toMatchObject({ endpoints: ["https://wns2-par02p.notify.windows.com/w/?token=x"] });
  await subscribed(a, "a-secret");
  expect((await ask(b, { type: "push_unsubscribe", endpoint: service.endpoint("a-secret") })).endpoints).toEqual([]);
  expect((await ask(a, { type: "push_info" })).endpoints).toContain(service.endpoint("a-secret"));
  expect(await ask(b, { type: "push_test" })).toEqual({ type: "push_tested", delivered: 0, failed: 0 });
  expect(service.received).toEqual([]);
  // The owner's device list never shows subscriptions.
  expect(JSON.stringify(await ask(owner, { type: "list_devices" }))).not.toContain("a-secret");
});

test("each trigger pushes its kind with the title, and never prompt text, paths or an email", async () => {
  const { owner, url } = await setup();
  const d = await phone(owner, url);
  const sub = await subscribed(d, "s1");
  const id = await session(owner); // untitled: the core titles it from the prompt, never pushed
  const payloads = async (n: number) => {
    await until(() => service.received.length >= n);
    return Promise.all(service.received.map((r) => sub.open(r.body)));
  };
  await ask(owner, { type: "prompt", session: id, text: "write SECRET-PROMPT-TEXT on the first line\nand more" });
  expect((await payloads(1))[0]).toMatchObject({
    kind: "needs_you",
    session: id,
    title: `a session in ${dir.path.split("/").at(-1)}`,
  });
  expect((await ask(owner, { type: "list_sessions" })).sessions[0].title).toContain("SECRET-PROMPT-TEXT");
  expect(service.received[0]!.headers.urgency).toBe("high");
  await ask(owner, { type: "attach", session: id, from: 0 });
  const asked = (await owner.waitFor((u) => u.type === "event" && u.event.type === "asked")) as {
    event: { ask: string };
  };
  await ask(owner, { type: "answer", session: id, ask: asked.event.ask, choice: "allow" });
  expect((await payloads(2))[1]).toMatchObject({ kind: "completed", session: id });
  expect(service.received[1]!.headers.urgency).toBe("normal");
  await Bun.sleep(300);
  await ask(owner, { type: "prompt", session: id, text: "die" });
  expect((await payloads(3))[2]).toMatchObject({ kind: "failed", session: id });
  for (const r of service.received) {
    const text = JSON.stringify(await sub.open(r.body));
    for (const secret of ["SECRET", "hello.txt", dir.path, "@"]) expect(text).not.toContain(secret);
    expect(Object.keys(JSON.parse(text)).sort()).toEqual(["core", "kind", "session", "tag", "title", "v"]);
  }
});

/** A core whose first profile is at its limit in the FakeDriver, with a device subscribed. */
async function limited(switchOnLimit: boolean) {
  dir = tempDir();
  const specs = ["full-a", "b"].map((id) => ({ id, dir: join(dir.path, "profiles", id) }));
  for (const s of specs) mkdirSync(s.dir, { recursive: true });
  service = fakePushService();
  fake = await startFake(join(dir.path, "core"), {
    remote: { listen: "127.0.0.1:0", pushContact: CONTACT, pushTitles: false },
    remoteLayer: remoteLayer({ pushTiming: { coalesceMs: 150 }, pushTestHosts: [service.host] }),
    profiles: specs,
    switchOnLimit,
    switchOrder: ["full-a", "b"],
    defaults: { profile: "full-a" },
  });
  const owner = await fake.client();
  const d = await phone(owner, `ws://${(await ask(owner, { type: "core_info" })).remote.address}/`);
  return { owner, d, sub: await subscribed(d, "s2") };
}

test("an account at its limit pushes as such, not as a plain failure", async () => {
  const { owner, sub } = await limited(false);
  const id = await session(owner);
  await ask(owner, { type: "prompt", session: id, text: "heavy" });
  await until(() => service.received.length >= 1);
  await Bun.sleep(400);
  expect((await Promise.all(service.received.map((r) => sub.open(r.body)))).map((p) => p.kind)).toEqual(["limit"]);
});

test("a switch because of a limit pushes under the limits setting, and kinds turned off are not pushed", async () => {
  const { owner, d, sub } = await limited(true);
  const id = await session(owner);
  await ask(owner, { type: "prompt", session: id, text: "heavy" });
  await until(() => service.received.length >= 1);
  await Bun.sleep(400);
  const kinds = await Promise.all(service.received.map((r) => sub.open(r.body)));
  // The limit, the switch and the turn run again all fall in one window: the switch is what it says.
  expect(kinds.map((p) => p.kind)).toEqual(["switched"]);
  expect(kinds[0]!.title).toBe("a session");
  await ask(d, { type: "push_kinds", kinds: { limits: false, completed: false } });
  await ask(owner, { type: "configure_agent", session: id, profile: "full-a" });
  await ask(owner, { type: "prompt", session: id, text: "heavy" });
  await Bun.sleep(600);
  expect(service.received).toHaveLength(1);
});

test("no push while the device is attached to the session, and a burst makes one push", async () => {
  const { owner, url } = await setup();
  const d = await phone(owner, url);
  const sub = await subscribed(d, "s3");
  const id = await session(owner);
  await ask(d, { type: "attach", session: id, from: 0 });
  await ask(owner, { type: "prompt", session: id, text: "hello" });
  await Bun.sleep(400);
  expect(service.received).toEqual([]);
  await ask(d, { type: "detach", session: id });
  for (let i = 0; i < 3; i++) await ask(owner, { type: "prompt", session: id, text: "hello" });
  await until(() => service.received.length >= 1);
  await Bun.sleep(400);
  expect(service.received).toHaveLength(1);
  expect((await sub.open(service.received[0]!.body)).kind).toBe("completed");
});

test("a question answered within the window is not pushed", async () => {
  const { owner, url } = await setup();
  const d = await phone(owner, url);
  await subscribed(d, "s4");
  await ask(d, { type: "push_kinds", kinds: { completed: false } });
  const id = await session(owner);
  await ask(owner, { type: "attach", session: id, from: 0 });
  await ask(owner, { type: "prompt", session: id, text: "write" });
  const asked = (await owner.waitFor((u) => u.type === "event" && u.event.type === "asked")) as {
    event: { ask: string };
  };
  await ask(owner, { type: "answer", session: id, ask: asked.event.ask, choice: "allow" });
  await Bun.sleep(400);
  expect(service.received).toEqual([]);
});

test("a subscription the service says is gone is removed, and the log never shows its secret path", async () => {
  const { owner, url } = await setup();
  const d = await phone(owner, url);
  await subscribed(d, "very-secret-path");
  service.state.status = 410;
  expect(await ask(d, { type: "push_test" })).toEqual({ type: "push_tested", delivered: 0, failed: 1 });
  expect((await ask(d, { type: "push_info" })).endpoints).toEqual([]);
  expect(fake!.notes.some((n) => n.includes("is gone: removed"))).toBe(true);
  expect(fake!.notes.join("\n")).not.toContain("very-secret-path");
  service.state.status = 500;
  await subscribed(d, "other-secret");
  expect(await ask(d, { type: "push_test" })).toEqual({ type: "push_tested", delivered: 0, failed: 1 });
  expect((await ask(d, { type: "push_info" })).endpoints).toHaveLength(1);
  expect(fake!.notes.join("\n")).not.toContain("other-secret");
});

test("revoking a device or its unpairing removes its subscriptions with it", async () => {
  const { owner, url } = await setup();
  const a = await phone(owner, url, "a");
  const b = await phone(owner, url, "b");
  await subscribed(a, "sub-of-a");
  await subscribed(b, "sub-of-b");
  const file = () => readFileSync(join(fake!.data, "devices.json"), "utf8");
  expect(file()).toContain("sub-of-a");
  await ask(b, { type: "unpair" });
  const { devices } = await ask(owner, { type: "list_devices" });
  await ask(owner, { type: "revoke_device", device: devices.find((x: { name: string }) => x.name === "a").id });
  expect(file()).not.toContain("sub-of-a");
  expect(file()).not.toContain("sub-of-b");
  const id = await session(owner);
  await ask(owner, { type: "prompt", session: id, text: "hello" });
  await Bun.sleep(400);
  expect(service.received).toEqual([]);
});

test("the contact is an https address, never an email, and pushHosts adds a host the owner trusts", async () => {
  const { remoteProblem } = await import("../src/core/config.ts");
  const { endpointProblem } = await import("../src/core/push.ts");
  for (const bad of [
    "mailto:owner@example.org",
    "owner@example.org",
    "http://example.org",
    "https://owner@example.org",
    3,
  ])
    expect(remoteProblem("pushContact", bad)).toBe(
      "remote.pushContact should be an https:// address of yours, never an email",
    );
  expect(remoteProblem("pushContact", "https://example.org")).toBeUndefined();
  expect(remoteProblem("pushHosts", ["push.example.org", ".example.net"])).toBeUndefined();
  expect(remoteProblem("pushHosts", ["https://push.example.org"])).toBeString();
  expect(endpointProblem("https://push.example.org/x")).toBeString();
  expect(endpointProblem("https://push.example.org/x", ["push.example.org"])).toBeUndefined();
  expect(endpointProblem("https://a.b.example.net/x", [".example.net"])).toBeUndefined();
  service = fakePushService();
  dir = tempDir();
});

test("with a relay, the token's contact is the relay's https address", async () => {
  const { owner, url } = await setup({ pushContact: undefined, relay: "ws://127.0.0.1:9" });
  const d = await phone(owner, url);
  await subscribed(d, "s5");
  await ask(d, { type: "push_test" });
  expect(vapidClaims(service.received[0]!.headers.authorization!).sub).toBe("https://127.0.0.1:9");
});

test("a push service that never answers is given up on at the deadline, and a redirect is not followed", async () => {
  const { owner, url } = await setup({ pushContact: CONTACT }, {}, 300);
  const d = await phone(owner, url);
  await subscribed(d, "s6");
  service.state.status = 0;
  const at = Date.now();
  expect(await ask(d, { type: "push_test" })).toEqual({ type: "push_tested", delivered: 0, failed: 1 });
  expect(Date.now() - at).toBeLessThan(2000);
  service.state.status = 302;
  expect(await ask(d, { type: "push_test" })).toEqual({ type: "push_tested", delivered: 0, failed: 1 });
  expect(service.received.filter((r) => r.path === "/elsewhere")).toEqual([]);
});

test("a device keeps at most four subscriptions, the newest, and the same endpoint replaces its own", async () => {
  const { owner, url } = await setup();
  const d = await phone(owner, url);
  for (let i = 1; i <= 5; i++) await subscribed(d, `n${i}`);
  await subscribed(d, "n5");
  expect((await ask(d, { type: "push_info" })).endpoints).toEqual([2, 3, 4, 5].map((i) => service.endpoint(`n${i}`)));
});
