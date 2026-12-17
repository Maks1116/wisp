import { afterEach, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { planEstimates } from "../src/core/allowance.ts";
import { remoteLayer } from "../src/core/remote.ts";
import { type LedgerEntry, turnReader, UsageLedger } from "../src/core/usage-ledger.ts";
import { localDay, usageStats } from "../src/core/usage-stats.ts";
import type { Actor, Event, EventBody, RequestBody, Usage } from "../src/protocol.ts";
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
const DAY = 24 * HOUR;
const ANN: Actor = { kind: "user", name: "ann", device: { id: "dev-ann", name: "ann's laptop" } };
const OWNER: Actor = { kind: "user", name: "val" };
const USAGE: Usage = { input: 10, output: 20, cacheRead: 300, cacheWrite: 40, costUsd: 0.5, durationMs: 1000 };

function log(bodies: [Actor, EventBody][], start = 1_000): Event[] {
  return bodies.map(([by, body], seq) => ({ seq, at: start + seq, by, ...body }) as Event);
}

function entry(over: Partial<LedgerEntry>): LedgerEntry {
  return {
    at: 0,
    name: "val",
    profile: "default",
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    durationMs: 0,
    session: "s",
    ...over,
  };
}

test("a turn belongs to who prompted it, a woken one to who made the session, with its subagents' tokens", () => {
  const events = log([
    [ANN, { type: "session_created", cwd: "/srv/ann", title: "" }],
    [
      { kind: "agent", agent: "a1" },
      { type: "agent_model", agent: "a1", model: "opus", resolved: "claude-opus-5" },
    ],
    [OWNER, { type: "prompt", agent: "a1", text: "secret plans" }],
    [
      { kind: "agent", agent: "a1" },
      {
        type: "subagent_ended",
        agent: "a1",
        subagent: "x",
        outcome: "completed",
        usage: { tokens: 500, toolUses: 1, durationMs: 5 },
      },
    ],
    [{ kind: "core" }, { type: "turn_ended", agent: "a1", reason: "completed", usage: USAGE, profile: "work" }],
    [
      { kind: "agent", agent: "a1" },
      { type: "prompt", agent: "a1", text: "a task finished" },
    ],
    [
      { kind: "agent", agent: "a1" },
      { type: "turn_ended", agent: "a1", reason: "completed", usage: USAGE },
    ],
    [OWNER, { type: "prompt", agent: "a1", text: "no usage" }],
    [{ kind: "core" }, { type: "turn_ended", agent: "a1", reason: "failed", message: "gone" }],
  ]);
  const read = turnReader("s1");
  const entries = events.flatMap((e) => read(e) ?? []);
  expect(entries).toEqual([
    {
      at: 1004,
      name: "val",
      profile: "work",
      model: "claude-opus-5",
      ...{ input: 10, output: 20, cacheRead: 300, cacheWrite: 40, subagents: 500, costUsd: 0.5, durationMs: 1000 },
      session: "s1",
    },
    {
      at: 1006,
      device: "dev-ann",
      name: "ann's laptop",
      profile: "default",
      model: "claude-opus-5",
      ...{ input: 10, output: 20, cacheRead: 300, cacheWrite: 40, costUsd: 0.5, durationMs: 1000 },
      session: "s1",
    },
  ]);
  expect(JSON.stringify(entries)).not.toContain("secret");
});

test("a first start fills the ledger from the session logs once, then reads it, and spent reads one pair", () => {
  dir = tempDir();
  const sessions = [
    {
      id: "s1",
      events: log([
        [ANN, { type: "session_created", cwd: "/x", title: "" }],
        [ANN, { type: "prompt", agent: "a1", text: "hi" }],
        [{ kind: "core" }, { type: "turn_ended", agent: "a1", reason: "completed", usage: USAGE, profile: "work" }],
      ]),
    },
  ];
  const first = new UsageLedger(dir.path, () => sessions);
  expect(first.entries.length).toBe(1);
  expect(readFileSync(first.path, "utf8").trim().split("\n").length).toBe(1);
  // A later start reads the file and never the logs again.
  const again = new UsageLedger(dir.path, () => {
    throw new Error("read the logs again");
  });
  expect(again.entries).toEqual(first.entries);
  const s = { id: "s1", events: [...sessions[0]!.events] };
  const more = log(
    [
      [ANN, { type: "prompt", agent: "a1", text: "again" }],
      [{ kind: "core" }, { type: "turn_ended", agent: "a1", reason: "completed", usage: USAGE, profile: "work" }],
    ],
    5_000,
  ).map((e, i) => ({ ...e, seq: 3 + i }));
  for (const e of more) {
    s.events.push(e);
    again.recorded(s, e);
  }
  expect(again.entries.length).toBe(2);
  expect(again.spent("dev-ann", "work", 0)).toEqual({ turns: 2, tokens: 740, costUsd: 1 });
  expect(again.spent("dev-ann", "work", 2_000)).toEqual({ turns: 1, tokens: 370, costUsd: 0.5 });
  expect(again.spent(undefined, "work", 0).turns).toBe(0);
  writeFileSync(again.path, `${readFileSync(again.path, "utf8")}{"at":`);
  expect(new UsageLedger(dir.path, () => []).entries.length).toBe(2);
});

test("stats: lifetime tokens in three, peak day, longest turn, streaks in local days, and an estimate per window", () => {
  const now = new Date(2026, 11, 17, 12).getTime();
  const at = (daysAgo: number, hour = 10) => new Date(2026, 11, 17 - daysAgo, hour).getTime();
  const entries = [
    entry({ at: at(9), input: 100, durationMs: 5 * 60_000 }),
    entry({ at: at(8), input: 100 }),
    entry({ at: at(7), input: 100 }),
    entry({ at: at(3), input: 50 }),
    entry({ at: at(3, 11), input: 400, durationMs: 3 * HOUR + 12 * 60_000 }),
    entry({ at: at(1), input: 10 }),
    entry({ at: at(0, 9), input: 10, costUsd: 3, profile: "work" }),
    entry({ at: at(0, 10), device: "d1", name: "ann", input: 7, costUsd: 1, profile: "work" }),
  ];
  const limits = [
    { backend: "claude", profile: "work", windows: [{ name: "five_hour", usedPercent: 40, resetsAt: now + 2 * HOUR }] },
  ];
  const plan = planEstimates({
    entries: () => entries,
    since: () => [],
    readings: () => [],
    kept: (profile) => limits.find((l) => l.profile === profile),
    now: () => now,
  });
  const allowance = (device: string) => (device === "d1" ? 20 : undefined);
  const stats = usageStats({ entries, viewer: { kind: "full" }, isLimited: () => true, limits, now, plan, allowance });
  expect(stats.people[0]).toEqual({
    who: "val",
    you: true,
    turns: 7,
    tokens: { input: 770, output: 0, cacheRead: 0 },
    peakDay: 450,
    longestTurnMs: 3 * HOUR + 12 * 60_000,
    streak: 2,
    longestStreak: 3,
  });
  expect(stats.people[1]).toMatchObject({ who: "ann", tokens: { input: 7 }, streak: 1 });
  const work = stats.accounts.find((a) => a.profile === "work")!;
  const five = work.windows.find((w) => w.name === "five_hour")!;
  // No spans of readings yet: the estimate is each one's share of the window's units.
  expect(five).toMatchObject({ since: now - 3 * HOUR, usedPercent: 40, spans: 0 });
  expect(five.people).toEqual([
    { who: "val", you: true, tokens: { input: 10, output: 0, cacheRead: 0 }, used: 23.5 },
    { who: "ann", tokens: { input: 7, output: 0, cacheRead: 0 }, used: 16.5, allowance: 20 },
  ]);
  // No reset known: the window is the last seven days, with no estimate.
  const week = work.windows.find((w) => w.name === "seven_day")!;
  expect(week.since).toBe(now - 7 * DAY);
  expect(week.people.every((p) => p.used === undefined)).toBe(true);
  expect(JSON.stringify(stats)).not.toContain("$");
  expect(JSON.stringify(stats)).not.toContain("cost");
  expect(localDay(at(0, 0))).toBe(localDay(at(0, 23)));
});

test("a guest sees you, owner and guest numbers that hold across asks, and only accounts it spent on", () => {
  const now = HOUR;
  const entries = [
    entry({ at: 1, device: "g-late", name: "zed", profile: "a" }),
    entry({ at: 2, device: "full-phone", name: "val's phone", profile: "a" }),
    entry({ at: 3, device: "g-me", name: "me", profile: "b" }),
    entry({ at: 4, name: "val", profile: "c" }),
    entry({ at: 5, device: "g-other", name: "bo", profile: "b" }),
  ];
  const ask = (device: string) =>
    usageStats({
      entries,
      viewer: { kind: "guest", device },
      isLimited: (d) => d.startsWith("g-"),
      limits: [],
      now,
    });
  const mine = ask("g-me");
  expect(mine.people.map((p) => p.who).sort()).toEqual(["guest 1", "guest 2", "owner", "you"]);
  expect(mine.people[0]!.who).toBe("you");
  expect(mine.accounts.map((a) => a.profile)).toEqual(["b"]);
  expect(mine.accounts[0]!.windows[0]!.people.map((p) => p.who)).toEqual(["you", "guest 2"]);
  expect(ask("g-me")).toEqual(mine);
  const text = JSON.stringify(mine);
  for (const secret of ["g-late", "full-phone", "g-other", "zed", "phone", 'bo"', "val", '"s"']) {
    expect(text).not.toContain(secret);
  }
  const full = (device?: string) =>
    usageStats({
      entries,
      viewer: { kind: "full", ...(device ? { device } : {}) },
      isLimited: () => false,
      limits: [],
      now,
    });
  expect(full().people.find((p) => p.who === "zed")?.device).toBe("g-late");
  expect(full().people.find((p) => p.who === "val")?.device).toBeUndefined();
  expect(JSON.stringify(full("full-phone"))).not.toContain("g-late");
});

const ask = (c: Watched | Device, body: RequestBody) => c.request(body) as Promise<any>;

async function guest(owner: Watched, name: string, reach?: "all") {
  const { ticket } = await ask(owner, { type: "create_ticket", worker: true, ...(reach ? { reach } : {}) });
  const d = await device({ ticket, name });
  open.push(d);
  await d.next((m) => m.type === "welcome");
  await ask(d, { type: "offer_worker", name, os: "linux", root: `/srv/${name}` });
  return d;
}

async function turn(c: Watched | Device, session: string, attach = true) {
  if (attach) await ask(c, { type: "attach", session, from: 0 });
  const { seq } = await ask(c, { type: "prompt", session, text: "hello" });
  const ended = (m: any) =>
    m.type === "event" && m.session === session && m.event.type === "turn_ended" && m.event.seq > seq;
  if ("waitFor" in c) await c.waitFor(ended, 4000);
  else await c.next(ended, 4000);
}

test("through the core: each person's turns are kept, a guest's reply names no one else, and a restart keeps them", async () => {
  dir = tempDir();
  const core = join(dir.path, "core");
  const options = {
    remote: { listen: "127.0.0.1:0", showEmail: true },
    remoteLayer: remoteLayer({ handshakeMs: 2000 }),
  };
  fake = await startFake(core, options);
  const owner = await fake.client();
  const ann = await guest(owner, "ann-laptop-x7");
  const den = await guest(owner, "den-box-q9");
  const laptop = await guest(owner, "my-laptop-k2", "all");
  const sessions: string[] = [];
  for (const [who, name] of [
    [ann, "ann-laptop-x7"],
    [den, "den-box-q9"],
    [laptop, "my-laptop-k2"],
  ] as const) {
    const { session } = await ask(who, { type: "create_session", cwd: `/srv/${name}`, worker: name });
    sessions.push(session.id);
    await turn(who, session.id);
  }
  const { session: mine } = await ask(owner, { type: "create_session", cwd: dir.path });
  sessions.push(mine.id);
  await turn(owner, mine.id);
  await turn(owner, mine.id, false);

  const seen = await ask(ann, { type: "stats" });
  expect(seen.people.map((p: { who: string }) => p.who).sort()).toEqual(["guest 1", "owner", "you"]);
  expect(seen.people.find((p: { who: string }) => p.who === "owner").turns).toBe(3);
  const text = JSON.stringify(seen);
  const secrets = [
    "den-box-q9",
    "my-laptop-k2",
    deviceId(den.keyPair.publicKey),
    deviceId(laptop.keyPair.publicKey),
    deviceId(ann.keyPair.publicKey),
    dir.path,
    ...sessions,
  ];
  for (const secret of secrets) expect(text).not.toContain(secret);

  const all = await ask(owner, { type: "stats" });
  const names = all.people.map((p: { who: string }) => p.who);
  expect(names).toEqual(expect.arrayContaining(["ann-laptop-x7", "den-box-q9", "my-laptop-k2"]));
  expect(all.people[0]).toMatchObject({ you: true, turns: 2 });
  const fromLaptop = await ask(laptop, { type: "stats" });
  expect(fromLaptop.people.find((p: { you?: boolean }) => p.you).who).toBe("my-laptop-k2");

  for (const d of open.splice(0)) d.close();
  owner.close();
  await fake.core.stop();
  fake = await startFake(core, options);
  const later = await ask(await fake.client(), { type: "stats" });
  expect(later.people).toEqual(all.people);
  const lines = readFileSync(join(fake.data, "usage.jsonl"), "utf8").trim().split("\n");
  expect(lines.length).toBe(5);
  expect(lines.join("")).not.toContain("hello");
});
