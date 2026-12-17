import { afterEach, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { clock, GuestLimits, guestBlock, RESERVE_FRESH_MS, turnRefusal } from "../src/core/guest-limits.ts";
import { remoteLayer } from "../src/core/remote.ts";
import type { LedgerEntry } from "../src/core/usage-ledger.ts";
import type { Event, RequestBody } from "../src/protocol.ts";
import { deviceId } from "../src/wire/pairing.ts";
import { type FakeCore, startFake, tempDir, type Watched } from "./support/harness.ts";
import { type Device, device } from "./support/remote.ts";

let dir: ReturnType<typeof tempDir> | undefined;
let fake: FakeCore | undefined;
const open: Device[] = [];

afterEach(async () => {
  for (const d of open.splice(0)) d.close();
  await fake?.core.stop();
  fake = undefined;
  dir?.[Symbol.dispose]();
  dir = undefined;
});

const HOUR = 3_600_000;
const ask = (c: Watched | Device, body: RequestBody) => c.request(body) as Promise<any>;
const refusal = (p: Promise<unknown>) =>
  p.then(
    () => "no error",
    (e: { code?: string; message?: string }) => `${e.code}: ${e.message}`,
  );

function entry(at: number, costUsd: number): LedgerEntry {
  return {
    at,
    name: "ann",
    profile: "a",
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    costUsd,
    durationMs: 1,
    session: "s",
  };
}

test("the reserve blocks only on a fresh percent inside its window", () => {
  const now = new Date(2026, 11, 17, 12).getTime();
  const windows = [{ name: "five_hour", usedPercent: 85, resetsAt: now + 2 * HOUR }];
  const base = { rule: {}, reserve: { five_hour: 80 }, spent: () => [], now };
  expect(guestBlock({ ...base, kept: { windows, at: now - 60_000 } })).toBe("reserve reached, resets 14:00");
  expect(guestBlock({ ...base, kept: { windows, at: now - RESERVE_FRESH_MS - 1 } })).toBeUndefined();
  expect(guestBlock({ ...base, kept: { windows } })).toBeUndefined();
  expect(guestBlock({ ...base, kept: undefined })).toBeUndefined();
  const past = [{ name: "five_hour", usedPercent: 99, resetsAt: now - 1 }];
  expect(guestBlock({ ...base, kept: { windows: past, at: now } })).toBeUndefined();
  expect(guestBlock({ ...base, reserve: { five_hour: 90 }, kept: { windows, at: now } })).toBeUndefined();
  const week = [{ name: "seven_day", usedPercent: 50, resetsAt: now + 50 * HOUR }];
  expect(guestBlock({ ...base, reserve: { seven_day: 50 }, kept: { windows: week, at: now } })).toBe(
    `weekly reserve reached, resets ${clock(now + 50 * HOUR, now)}`,
  );
  expect(clock(now + 50 * HOUR, now)).toBe("Sat 14:00");
});

test("a budget counts the ledger since the window began, and a rolling one frees up as turns leave it", () => {
  const now = new Date(2026, 11, 17, 12).getTime();
  const entries = [entry(now - 4 * HOUR, 2), entry(now - HOUR, 3)];
  const spent = (since: number) => entries.filter((e) => e.at >= since);
  const base = { reserve: {}, spent, now, kept: undefined };
  expect(guestBlock({ ...base, rule: { budget: { five_hour: 5 } } })).toBe("over budget, resets 13:00");
  expect(guestBlock({ ...base, rule: { budget: { five_hour: 6 } } })).toBeUndefined();
  const kept = { windows: [{ name: "five_hour", usedPercent: 1, resetsAt: now + 30 * 60_000 }], at: 0 };
  // The account's own window began 4.5 hours ago: both turns count, and it resets with the account.
  expect(guestBlock({ ...base, kept, rule: { budget: { five_hour: 5 } } })).toBe("over budget, resets 12:30");
  expect(guestBlock({ ...base, rule: { budget: { seven_day: 1 } } })).toMatch(/^over weekly budget, resets /);
});

test("caps refuse a model, an effort above the cap, ultracode with a cap, and one turn too many", () => {
  const rule = { models: ["fake-2"], effort: "medium", sessions: 1 };
  expect(turnRefusal(rule, { model: "fake-1", effort: "low", ultracode: false }, 0)).toBe(
    "fake-1 is not allowed for guests: /model",
  );
  expect(turnRefusal(rule, { model: "fake-2", effort: "high", ultracode: false }, 0)).toBe(
    "effort above medium is not allowed for guests: /effort",
  );
  expect(turnRefusal(rule, { model: "fake-2", effort: null, ultracode: false }, 0)).toMatch(/^effort above/);
  expect(turnRefusal(rule, { model: "fake-2", effort: "low", ultracode: true }, 0)).toBe(
    "ultracode is not allowed for guests",
  );
  expect(turnRefusal(rule, { model: "fake-2", effort: "low", ultracode: false }, 1)).toBe("one session at a time");
  expect(turnRefusal(rule, { model: "fake-2", effort: "low", ultracode: false }, 0)).toBeUndefined();
  expect(turnRefusal({}, { model: "x", effort: null, ultracode: true }, 9)).toBeUndefined();
});

test("limits are kept in their own file, a device's parts over the general rule, and bad ones refused", () => {
  dir = tempDir();
  const limits = new GuestLimits(dir.path);
  const id = "a".repeat(24);
  limits.set({ reserve: { five_hour: 80 }, rule: { budget: { five_hour: 5, seven_day: 20 }, effort: "high" } });
  limits.set({ device: id, rule: { budget: { five_hour: 1 } } });
  expect(new GuestLimits(dir.path).ruleFor(id)).toEqual({ budget: { five_hour: 1 }, effort: "high" });
  expect(new GuestLimits(dir.path).ruleFor("b".repeat(24)).budget).toEqual({ five_hour: 5, seven_day: 20 });
  expect(limits.reserve).toEqual({ five_hour: 80 });
  const bad = [
    { reserve: { five_hour: 101 } },
    { reserve: { ten_hour: 5 } },
    { rule: { effort: "huge" } },
    { rule: { sessions: 0 } },
    { rule: { budget: { five_hour: -1 } } },
    { rule: { models: [3] } },
    { device: "nope", rule: {} },
    {},
  ];
  for (const r of bad) expect(() => limits.set(r)).toThrow();
  limits.set({ device: id, rule: {} });
  limits.set({ reserve: {} });
  expect(limits.list()).toEqual({ general: { budget: { five_hour: 5, seven_day: 20 }, effort: "high" }, devices: {} });
  writeFileSync(join(dir.path, "guest-limits.json"), "{nonsense");
  expect(new GuestLimits(dir.path).list()).toEqual({ devices: {} });
});

/** Profiles `a` and `b`, a guest `ann` lending /srv/ann, and `limits.json` as given. */
async function setup(kept: object[] = []) {
  dir = tempDir();
  const specs = ["a", "b"].map((id) => ({ id, dir: join(dir!.path, "profiles", id) }));
  for (const spec of specs) mkdirSync(spec.dir, { recursive: true });
  const data = join(dir.path, "core", "data");
  mkdirSync(data, { recursive: true });
  writeFileSync(join(data, "limits.json"), JSON.stringify(kept));
  fake = await startFake(join(dir.path, "core"), {
    profiles: specs,
    remote: { listen: "127.0.0.1:0" },
    remoteLayer: remoteLayer({ handshakeMs: 2000 }),
  });
  const owner = await fake.client();
  const { ticket } = await ask(owner, { type: "create_ticket", worker: true });
  const ann = await device({ ticket, name: "ann" });
  open.push(ann);
  await ann.next((m) => m.type === "welcome");
  await ask(ann, { type: "offer_worker", name: "ann", os: "linux", root: "/srv/ann" });
  return { owner, ann, id: deviceId(ann.keyPair.publicKey) };
}

async function session(ann: Device): Promise<string> {
  const { session } = await ask(ann, { type: "create_session", cwd: "/srv/ann", worker: "ann" });
  await ask(ann, { type: "attach", session: session.id, from: 0 });
  return session.id;
}

const events = (c: Device, s: string): Event[] =>
  c.seen.flatMap((m: any) => (m.type === "event" && m.session === s ? [m.event] : []));

/** Prompts, then waits for the turn that prompt started to end. */
async function turn(c: Device, s: string, text = "hello") {
  const { seq } = await ask(c, { type: "prompt", session: s, text });
  return (await c.next(
    (m: any) => m.type === "event" && m.session === s && m.event.type === "turn_ended" && m.event.seq > seq,
    4000,
  )) as any;
}

test("only the core's machine reads and sets the limits", async () => {
  const { owner, ann, id } = await setup();
  await ask(owner, { type: "set_guest_limits", device: id, rule: { sessions: 2 } });
  expect(await ask(owner, { type: "list_guest_limits" })).toEqual({
    type: "guest_limits",
    devices: { [id]: { sessions: 2 } },
  });
  expect(await refusal(ask(ann, { type: "list_guest_limits" }))).toMatch(/^forbidden/);
  expect(await refusal(ask(ann, { type: "set_guest_limits", rule: {} }))).toMatch(/^forbidden/);
});

test("over budget a guest's prompt is refused, its fallback account takes it, and the owner never waits", async () => {
  const { owner, ann, id } = await setup();
  await ask(owner, { type: "set_guest_accounts", device: id, profiles: ["a", "b"] });
  await ask(owner, { type: "set_guest_limits", rule: { budget: { five_hour: 0.001 } } });
  const s = await session(ann);
  expect((await turn(ann, s)).event.profile).toBe("a");
  // a is spent: the next prompt runs on b, said with why.
  const second = await turn(ann, s);
  expect(second.event.profile).toBe("b");
  const moved = events(ann, s).find((e) => e.type === "agent_profile" && e.profile === "b") as any;
  expect(moved.reason).toMatch(/^a: over budget, resets (\w{3} )?\d\d:\d\d$/);
  expect(await refusal(ask(ann, { type: "prompt", session: s, text: "hello" }))).toMatch(
    /^over_limit: over budget, resets (\w{3} )?\d\d:\d\d$/,
  );
  // The prompt refused was never recorded.
  expect(events(ann, s).filter((e) => e.type === "prompt").length).toBe(2);
  // The owner runs in the guest's session and in its own, over every guest limit.
  await owner.request({ type: "attach", session: s, from: 0 });
  const { seq } = await ask(owner, { type: "prompt", session: s, text: "hello" });
  await owner.waitFor((u: any) => u.type === "event" && u.event.type === "turn_ended" && u.event.seq > seq, 4000);
  const { session: mine } = await ask(owner, { type: "create_session", cwd: dir!.path });
  expect((await ask(owner, { type: "prompt", session: mine.id, text: "hello" })).type).toBe("prompted");
  const stats = await ask(ann, { type: "stats" });
  const you = stats.accounts.flatMap((a: any) => a.windows).find((w: any) => w.name === "five_hour").people[0];
  expect(you).toMatchObject({ who: "you", budget: 0.001 });
  const all = await ask(owner, { type: "stats" });
  const rows = all.accounts.flatMap((a: any) => a.windows.flatMap((w: any) => w.people));
  expect(rows.find((p: any) => p.who === "ann").budget).toBe(0.001);
  expect(rows.find((p: any) => p.you).budget).toBeUndefined();
});

test("the reserve holds guests back on a fresh percent only, and never the owner", async () => {
  const now = Date.now();
  const windows = [{ name: "five_hour", usedPercent: 85, resetsAt: now + 2 * HOUR }];
  const { owner, ann, id } = await setup([
    { backend: "claude", profile: "a", windows, at: now },
    { backend: "claude", profile: "b", windows, at: now - RESERVE_FRESH_MS - 60_000 },
  ]);
  await ask(owner, { type: "set_guest_limits", reserve: { five_hour: 80 } });
  await ask(owner, { type: "set_guest_accounts", device: id, profiles: ["a"] });
  const s = await session(ann);
  expect(await refusal(ask(ann, { type: "prompt", session: s, text: "hello" }))).toMatch(
    /^over_limit: reserve reached, resets (\w{3} )?\d\d:\d\d$/,
  );
  // b's percent is stale: it does not block.
  await ask(owner, { type: "set_guest_accounts", device: id, profiles: ["b"] });
  expect((await turn(ann, s)).event.profile).toBe("b");
  const { session: mine } = await ask(owner, { type: "create_session", cwd: dir!.path });
  await ask(owner, { type: "configure_agent", session: mine.id, profile: "a" });
  expect((await ask(owner, { type: "prompt", session: mine.id, text: "hello" })).type).toBe("prompted");
});

test("a guest is offered and allowed only its models and efforts, whatever its client sends", async () => {
  const { owner, ann } = await setup();
  await ask(owner, { type: "set_guest_limits", rule: { models: ["fake-1"], effort: "low" } });
  const s = await session(ann);
  const options = await ask(ann, { type: "agent_options", session: s });
  expect(options.models.map((m: any) => [m.id, m.efforts])).toEqual([["fake-1", ["low"]]]);
  const info = (await ask(ann, { type: "list_sessions" })).sessions.find((x: any) => x.id === s);
  expect(info.agents[0]).toMatchObject({ model: "fake-1", effort: "low" });
  const sent = [{ model: "fake-2" }, { effort: "high" }, { effort: null }, { ultracode: true }];
  for (const change of sent) {
    expect(await refusal(ask(ann, { type: "configure_agent", session: s, ...change }))).toMatch(/^over_limit: /);
  }
  expect((await turn(ann, s)).event.reason).toBe("completed");
  // A cap set after the session was made holds its next turn.
  await ask(owner, { type: "set_guest_limits", rule: { models: ["fake-2"] } });
  expect(await refusal(ask(ann, { type: "prompt", session: s, text: "hello" }))).toBe(
    "over_limit: fake-1 is not allowed for guests: /model",
  );
  // The owner's own picker is whole.
  const { session: mine } = await ask(owner, { type: "create_session", cwd: dir!.path });
  expect((await ask(owner, { type: "agent_options", session: mine.id })).models.length).toBe(3);
});

test("a guest runs only so many turns at once", async () => {
  const { owner, ann } = await setup();
  await ask(owner, { type: "set_guest_limits", rule: { sessions: 1 } });
  const one = await session(ann);
  const two = await session(ann);
  await ask(ann, { type: "prompt", session: one, text: "hang" });
  await ann.next((m: any) => m.type === "delta" && m.session === one, 4000);
  expect(await refusal(ask(ann, { type: "prompt", session: two, text: "hello" }))).toBe(
    "over_limit: one session at a time",
  );
  await ask(ann, { type: "cancel", session: one });
  await ann.next((m: any) => m.type === "event" && m.session === one && m.event.type === "turn_ended", 4000);
  expect((await turn(ann, two)).event.reason).toBe("completed");
});

test("a turn the agent starts in a guest's session over its budget is stopped, saying why", async () => {
  const { owner, ann } = await setup();
  await ask(owner, { type: "set_guest_limits", rule: { budget: { five_hour: 0.001 } } });
  const s = await session(ann);
  await ask(ann, { type: "prompt", session: s, text: "background" });
  const woken = await ann.next(
    (m: any) => m.type === "event" && m.session === s && m.event.type === "turn_ended" && !!m.event.message,
    4000,
  );
  expect((woken as any).event.message).toMatch(/^over budget, resets (\w{3} )?\d\d:\d\d$/);
  expect(readFileSync(join(fake!.data, "usage.jsonl"), "utf8")).toContain(`"session":"${s}"`);
});
