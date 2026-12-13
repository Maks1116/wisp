import { afterEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PUSH_RECORD, pushTitle } from "../src/core/push.ts";
import { encryptPush } from "../src/core/webpush.ts";
import type { PushPayload } from "../src/protocol.ts";
import { pushCore } from "./support/push.ts";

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
async function until(check: () => boolean, ms = 5000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out");
    await Bun.sleep(10);
  }
}

test("a title a person gave or the agent wrote is pushed, a prompt's first line never is", async () => {
  core = await pushCore();
  const { owner, ask, service } = core;
  const d = await core.phone();
  const sub = await core.subscribed(d, "t1");
  const titles: string[] = [];
  const pushed = async () => {
    await until(() => service.received.length > titles.length);
    titles.push((await sub.open(service.received.at(-1)!.body)).title);
    await Bun.sleep(200);
  };
  const given = (await ask(owner, { type: "create_session", cwd: core.dir.path, title: "Fix the login page" })).session
    .id;
  await ask(owner, { type: "prompt", session: given, text: "hello" });
  await pushed();
  const summarised = (await ask(owner, { type: "create_session", cwd: core.dir.path })).session.id;
  // The fake agent names the session from the rest of this prompt, as a summary of its own.
  await ask(owner, { type: "prompt", session: summarised, text: "titled Login page fixes" });
  await pushed();
  const fromPrompt = (await ask(owner, { type: "create_session", cwd: core.dir.path })).session.id;
  await ask(owner, { type: "prompt", session: fromPrompt, text: "hello MARKER-IN-FIRST-LINE" });
  await pushed();
  expect(titles).toEqual(["Fix the login page", "Login page fixes", `a session in ${core.dir.path.split("/").at(-1)}`]);
});

test("titles are cut by code point and made printable, and pushTitles = false says only 'a session'", () => {
  const emoji = "\u{1F600}".repeat(100);
  const cut = pushTitle({ title: emoji, cwd: "/" }, true);
  expect([...cut]).toHaveLength(80);
  expect(cut).toBe("\u{1F600}".repeat(80));
  expect(pushTitle({ cwd: "/home/me/a\nb" }, true)).toBe("a session in a?b");
  expect(pushTitle({ cwd: "/" }, true)).toBe("a session");
  expect(pushTitle({ title: "Mine", cwd: "/x" }, false)).toBe("a session");
});

test("every push has the same length whatever it says, and the longest payload fits", async () => {
  core = await pushCore();
  const { owner, ask, service } = core;
  const d = await core.phone();
  await core.subscribed(d, "p1");
  await ask(d, { type: "push_test" });
  const id = (await ask(owner, { type: "create_session", cwd: core.dir.path, title: "\u{1F600}".repeat(80) })).session
    .id;
  await ask(owner, { type: "prompt", session: id, text: "die" });
  await until(() => service.received.length === 2);
  expect(service.received.map((r) => r.body.length)).toEqual([614, 614]);
  expect(21 + 65 + PUSH_RECORD + 16).toBe(614);
  const longest: PushPayload = {
    v: 1,
    kind: "needs_you",
    session: "s".repeat(36),
    title: '"'.repeat(40) + "\u{1F600}".repeat(40),
    core: "12345678",
    tag: `wisp-12345678-${"s".repeat(36)}`,
  };
  const keys = { p256dh: new Uint8Array(65), auth: new Uint8Array(16) };
  expect(new TextEncoder().encode(JSON.stringify(longest)).length).toBeLessThan(PUSH_RECORD);
  expect(await failing(encryptPush(new Uint8Array(PUSH_RECORD), keys, { padTo: PUSH_RECORD }))).toBeInstanceOf(Error);
});

test("each push uses a fresh sender key, and its topic is the session's under each subscription's own secret", async () => {
  core = await pushCore();
  const { owner, ask, service } = core;
  const a = await core.phone("a");
  const b = await core.phone("b");
  await core.subscribed(a, "k1");
  await core.subscribed(b, "k2");
  const id = (await ask(owner, { type: "create_session", cwd: core.dir.path })).session.id;
  for (let i = 0; i < 2; i++) {
    await ask(owner, { type: "prompt", session: id, text: "hello" });
    await until(() => service.received.length === 2 * (i + 1));
    await Bun.sleep(200);
  }
  const of = (path: string) => service.received.filter((r) => r.path === path);
  const [a1, a2] = of("/push/k1");
  const [b1] = of("/push/k2");
  expect(Buffer.from(a1!.body.subarray(21, 86)).equals(Buffer.from(a2!.body.subarray(21, 86)))).toBe(false);
  expect(a1!.headers.topic).toBe(a2!.headers.topic);
  expect(a1!.headers.topic).not.toBe(b1!.headers.topic);
});

test("with remote access turned off nothing is pushed, and subscriptions stay for when it is back", async () => {
  const { mkdtempSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { readConfig } = await import("../src/core/config.ts");
  const path = join(mkdtempSync(join(tmpdir(), "wisp-push-config-")), "config.toml");
  writeFileSync(path, '[remote]\nlisten = "127.0.0.1:0"\npushContact = "https://wisp.example.org"\n');
  const read = readConfig(path, false);
  if (!read.ok) throw new Error(read.problem);
  core = await pushCore(read.config.remote, { config: path, reload: () => readConfig(path, false), watchMs: 10_000 });
  const { owner, ask, service } = core;
  const d = await core.phone();
  await core.subscribed(d, "kept-sub");
  await ask(owner, { type: "set_config", edit: { table: "remote", key: "listen", unset: true } });
  await d.closed;
  const id = (await ask(owner, { type: "create_session", cwd: core.dir.path })).session.id;
  await ask(owner, { type: "prompt", session: id, text: "hello" });
  await Bun.sleep(400);
  expect(service.received).toEqual([]);
  expect(readFileSync(join(core.fake.data, "devices.json"), "utf8")).toContain("kept-sub");
});

test("the log never shows an endpoint's path, after a refused connection or a timeout", async () => {
  const closed = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
  const deadHost = `127.0.0.1:${closed.port}`;
  closed.stop(true);
  core = await pushCore({}, {}, { pushTestHosts: [deadHost], pushTiming: { coalesceMs: 150, timeoutMs: 300 } });
  const d = await core.phone();
  const { browserSubscription } = await import("./support/push.ts");
  const refused = await browserSubscription(`http://${deadHost}/push/REFUSED-SECRET`);
  await core.ask(d, { type: "push_subscribe", subscription: refused.json });
  expect(await core.ask(d, { type: "push_test" })).toEqual({ type: "push_tested", delivered: 0, failed: 1 });
  await core.ask(d, { type: "push_unsubscribe" });
  core.service.stop();
  const slow = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Promise<Response>(() => {}) });
  const slowCore = core;
  core = await pushCore(
    {},
    {},
    { pushTestHosts: [`127.0.0.1:${slow.port}`], pushTiming: { coalesceMs: 150, timeoutMs: 300 } },
  );
  await slowCore.stop().catch(() => {});
  const e = await core.phone();
  const late = await browserSubscription(`http://127.0.0.1:${slow.port}/push/TIMEOUT-SECRET`);
  await core.ask(e, { type: "push_subscribe", subscription: late.json });
  expect(await core.ask(e, { type: "push_test" })).toEqual({ type: "push_tested", delivered: 0, failed: 1 });
  slow.stop(true);
  const log = [...slowCore.fake.notes, ...core.fake.notes].join("\n");
  expect(log).toContain("ECONNREFUSED");
  expect(log).toContain("it did not answer in time");
  expect(log).not.toContain("SECRET");
});
