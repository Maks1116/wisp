import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { logPath, Session, type SessionHooks } from "../src/core/session.ts";
import type { CoreMessage, Event, EventBody } from "../src/protocol.ts";
import { fakeFactory } from "./support/fake.ts";
import { tempDir } from "./support/harness.ts";

const USER = { kind: "user", name: "ada" } as const;

function hooks(data: string): SessionHooks & { factory: ReturnType<typeof fakeFactory> } {
  mkdirSync(join(data, "sessions"), { recursive: true });
  const factory = fakeFactory();
  return { data, makeDriver: factory, note: () => {}, factory };
}

test("opening an interrupted session closes the question, the turn and the running state", () => {
  using dir = tempDir();
  const h = hooks(dir.path);
  const bodies: [EventBody, Event["by"]][] = [
    [{ type: "session_created", cwd: "/w", title: "w" }, USER],
    [{ type: "agent_added", agent: "a1", backend: "claude" }, { kind: "core" }],
    [{ type: "prompt", agent: "a1", text: "write" }, USER],
    [
      { type: "agent_state", agent: "a1", state: "working" },
      { kind: "agent", agent: "a1" },
    ],
    [
      { type: "asked", agent: "a1", ask: "q1", call: "c1", title: "Write x", choices: [] },
      { kind: "agent", agent: "a1" },
    ],
  ];
  const lines = bodies.map(([body, by], seq) => `${JSON.stringify({ seq, at: seq, by, ...body })}\n`);
  writeFileSync(logPath(dir.path, "s1"), lines.join(""));

  const session = Session.open("s1", h);
  const added = session.events.slice(5);
  expect(added.map((e) => e.type)).toEqual(["answered", "turn_ended", "agent_state"]);
  expect(added.every((e) => e.by.kind === "core")).toBe(true);
  expect(added[0]).toMatchObject({ ask: "q1", choice: null });
  expect(added[1]).toMatchObject({ reason: "failed", message: expect.stringContaining("core stopped") });
  expect(added[2]).toMatchObject({ state: "idle" });
  expect(session.info().agents).toEqual([
    { agent: "a1", backend: "claude", state: "idle", waiting: false, profile: "default" },
  ]);
  const stored = readFileSync(logPath(dir.path, "s1"), "utf8").trim().split("\n");
  expect(stored).toHaveLength(8);

  const reopened = Session.open("s1", h);
  expect(reopened.events).toHaveLength(8);
});

test("attach gives every event once and in order, however appends interleave with it", async () => {
  using dir = tempDir();
  const h = hooks(dir.path);
  const session = Session.create("s1", dir.path, "t", USER, h);
  const seen: number[][] = [];
  const attachAt = (from: number) => {
    const seqs: number[] = [];
    seen.push(seqs);
    session.attach((m: CoreMessage) => m.type === "event" && seqs.push(m.event.seq), from);
    return from;
  };
  const froms = [attachAt(0)];
  session.prompt(USER, undefined, "count 300");
  for (let i = 0; i < 40; i++) {
    await Bun.sleep(1);
    froms.push(attachAt(Math.max(0, session.events.length - (i % 5))));
  }
  while (session.events.at(-1)?.type !== "agent_state" || session.events.length < 300) await Bun.sleep(2);
  const last = session.events.length - 1;
  seen.forEach((seqs, i) => {
    const from = froms[i]!;
    expect(seqs).toEqual(Array.from({ length: last - from + 1 }, (_, k) => from + k));
  });
  expect(() => session.attach(() => {}, last + 2)).toThrow();
  await session.close();
});

test("the backend's conversation id is kept beside the log for the next core", async () => {
  using dir = tempDir();
  const h = hooks(dir.path);
  const session = Session.create("s1", dir.path, "t", USER, h);
  session.prompt(USER, undefined, "hello");
  await Bun.sleep(30);
  await session.close();
  expect(JSON.parse(readFileSync(join(dir.path, "sessions", "s1.json"), "utf8"))).toEqual({ a1: "fake-s1" });
  const later = hooks(dir.path);
  Session.open("s1", later).prompt(USER, "a1", "hello");
  expect(later.factory.drivers[0]!.ctx.resume).toBe("fake-s1");
});

test("a log from before turns named their profile opens and replays as it was", async () => {
  using dir = tempDir();
  const h = hooks(dir.path);
  const bodies: [EventBody, Event["by"]][] = [
    [{ type: "session_created", cwd: "/w", title: "w" }, USER],
    [{ type: "agent_added", agent: "a1", backend: "claude" }, { kind: "core" }],
    [{ type: "prompt", agent: "a1", text: "hello" }, USER],
    [
      { type: "turn_ended", agent: "a1", reason: "completed" },
      { kind: "agent", agent: "a1" },
    ],
  ];
  writeFileSync(
    logPath(dir.path, "s1"),
    bodies.map(([body, by], seq) => `${JSON.stringify({ seq, at: seq, by, ...body })}\n`).join(""),
  );
  const session = Session.open("s1", h);
  const seen: CoreMessage[] = [];
  session.attach((m) => seen.push(m), 0);
  const ended = seen.flatMap((m) => (m.type === "event" && m.event.type === "turn_ended" ? [m.event] : []));
  expect(ended).toHaveLength(1);
  expect(ended[0]!.profile).toBeUndefined();
  expect(session.info().agents[0]).toMatchObject({ state: "idle", profile: "default" });
  session.prompt(USER, "a1", "again");
  expect(readFileSync(logPath(dir.path, "s1"), "utf8")).toContain('"text":"again"');
  await session.close();
});
