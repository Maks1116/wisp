import { afterEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Event } from "../src/protocol.ts";
import { type FakeCore, isEvent, startFake, tempDir, type Watched } from "./support/harness.ts";
import { pushCore } from "./support/push.ts";

let dir: ReturnType<typeof tempDir> | undefined;
let fake: FakeCore | undefined;
let pushing: Awaited<ReturnType<typeof pushCore>> | undefined;
afterEach(async () => {
  await fake?.core.stop();
  await pushing?.stop();
  fake = pushing = undefined;
  dir?.[Symbol.dispose]();
});

async function session(): Promise<{ c: Watched; id: string }> {
  dir = tempDir();
  fake = await startFake(dir.path);
  const c = await fake.client();
  const { session } = await c.request({ type: "create_session", cwd: dir.path });
  await c.request({ type: "attach", session: session.id, from: 0 });
  return { c, id: session.id };
}
async function turn(c: Watched, id: string, text: string, done = (e: Event) => e.type === "turn_ended") {
  const { seq } = await c.request({ type: "prompt", session: id, text });
  await c.waitFor((u) => u.type === "event" && u.event.seq > seq && done(u.event), 5000);
}

/** The tree a client builds from the flat log: each subagent under its call, its events by type. */
function tree(events: Event[]) {
  const nodes = new Map<string, { under: string; lines: string[] }>();
  for (const e of events) {
    if (e.type === "subagent_started") nodes.set(e.subagent, { under: e.parent ?? `call ${e.call}`, lines: [] });
    const sub = "subagent" in e && e.type !== "subagent_started" ? e.subagent : undefined;
    if (sub) nodes.get(sub)?.lines.push(e.type === "subagent_ended" ? `ended ${e.outcome}` : e.type);
  }
  return Object.fromEntries(nodes);
}

test("parallel subagents: each event names its subagent, and the log rebuilds into a tree", async () => {
  const { c, id } = await session();
  await turn(c, id, "agents 2 1");
  const events = c.events();
  expect(tree(events)).toEqual({
    "sa1.0": { under: "call a1.0", lines: ["message", "tool_call", "tool_result", "ended completed"] },
    "sa1.1": { under: "call a1.1", lines: ["message", "tool_call", "tool_result", "ended completed"] },
  });
  const ended = events.find((e) => e.type === "subagent_ended")!;
  expect(ended).toMatchObject({ by: { kind: "agent", agent: "a1" }, model: "fake-1", usage: { tokens: 1200 } });
  // A client that ignores the new fields still sees every message in order.
  expect(events.filter((e) => e.type === "message").map((e) => (e as { text: string }).text)).toEqual([
    "part 0 says 0",
    "part 1 says 0",
    "All 2 parts done.",
  ]);
});

test("a nested subagent names its parent, and its call is the outer subagent's", async () => {
  const { c, id } = await session();
  await turn(c, id, "agents-nested");
  const events = c.events();
  expect(events.find((e) => e.type === "subagent_started" && e.subagent === "sa1.inner")).toMatchObject({
    parent: "sa1.outer",
    call: "a1.inner",
  });
  expect(events.find((e) => e.type === "tool_call" && e.call === "a1.inner")).toMatchObject({ subagent: "sa1.outer" });
  expect(Object.keys(tree(events))).toEqual(["sa1.outer", "sa1.inner"]);
});

test("a subagent's question waits for a person and says which subagent asks", async () => {
  const { c, id } = await session();
  const { seq } = await c.request({ type: "prompt", session: id, text: "agents-ask" });
  const asked = (await c.waitFor(isEvent("asked", (e) => e.seq > seq))) as { event: Extract<Event, { type: "asked" }> };
  expect(asked.event.subagent).toBe("sa1.w");
  await c.request({ type: "answer", session: id, ask: asked.event.ask, choice: "allow" });
  await c.waitFor(isEvent("turn_ended", (e) => e.seq > seq));
  expect(c.events().find((e) => e.type === "tool_result" && e.call === "sa1.w.w")).toMatchObject({
    ok: true,
    subagent: "sa1.w",
  });
});

test("a failing subagent, one cut by a cancel, and one in the background each end once", async () => {
  const { c, id } = await session();
  await turn(c, id, "agents-fail");
  const { seq } = await c.request({ type: "prompt", session: id, text: "agents-hang" });
  await c.waitFor(isEvent("subagent_started", (e) => e.seq > seq));
  await c.request({ type: "cancel", session: id });
  await c.waitFor(isEvent("turn_ended", (e) => e.seq > seq));
  await c.request({ type: "prompt", session: id, text: "agents-background" });
  const woke = (await c.waitFor(
    isEvent("prompt", (e) => e.by.kind === "agent"),
    5000,
  )) as { event: Event };
  await c.waitFor(
    isEvent("turn_ended", (e) => e.seq > woke.event.seq),
    5000,
  );
  const ends = c
    .events()
    .filter((e) => e.type === "subagent_ended")
    .map((e) => `${(e as { subagent: string }).subagent} ${(e as { outcome: string }).outcome}`);
  expect(ends).toEqual(["sa1.f failed", "sa2.h stopped", "sa3.b completed"]);
  const types = c.events().map((e) => e.type);
  expect(types.indexOf("subagent_ended", types.lastIndexOf("subagent_started"))).toBeGreaterThan(
    types.indexOf("turn_ended", types.lastIndexOf("subagent_started")),
  );
});

test("a subagent still running when the core stops ends as lost, by the core, and the log loads again", async () => {
  const { c, id } = await session();
  const { seq } = await c.request({ type: "prompt", session: id, text: "agents-hang" });
  await c.waitFor(isEvent("subagent_started", (e) => e.seq > seq));
  await fake!.core.stop();
  const log = readFileSync(join(fake!.data, "sessions", `${id}.jsonl`), "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l) as Event);
  const lost = log.find((e) => e.type === "subagent_ended");
  expect(lost).toMatchObject({ subagent: "sa1.h", outcome: "lost", by: { kind: "core" } });
  fake = await startFake(dir!.path);
  const again = await fake.client();
  await again.request({ type: "attach", session: id, from: 0 });
  await again.waitFor(isEvent("subagent_ended"));
  expect(again.events().filter((e) => e.type === "subagent_ended")).toHaveLength(1);
});

test("many subagents talking at once: a client attaching midway gets every event once, in order", async () => {
  const { c, id } = await session();
  const { seq } = await c.request({ type: "prompt", session: id, text: "agents 12 40" });
  await c.waitFor(isEvent("message", (e) => e.seq > seq + 100));
  const late = await fake!.client();
  await late.request({ type: "attach", session: id, from: 0 });
  await c.waitFor(
    isEvent("turn_ended", (e) => e.seq > seq),
    10_000,
  );
  const total = c.events().length;
  await late.waitFor(
    isEvent("turn_ended", (e) => e.seq > seq),
    10_000,
  );
  expect(late.events().map((e) => e.seq)).toEqual(Array.from({ length: total }, (_, i) => i));
  expect(late.events().filter((e) => e.type === "subagent_ended")).toHaveLength(12);
});

test("a subagent's question is a needs-you push, a subagent ending is not a push", async () => {
  pushing = await pushCore();
  const { owner, ask, service } = pushing;
  const d = await pushing.phone();
  const sub = await pushing.subscribed(d, "sub");
  const id = (await ask(owner, { type: "create_session", cwd: pushing.dir.path, title: "Helpers" })).session.id;
  await ask(owner, { type: "prompt", session: id, text: "agents 3 1" });
  const until = async (n: number) => {
    const end = Date.now() + 5000;
    while (service.received.length < n && Date.now() < end) await Bun.sleep(10);
    await Bun.sleep(300);
  };
  await until(1);
  await ask(owner, { type: "prompt", session: id, text: "agents-ask" });
  await until(2);
  const kinds = await Promise.all(service.received.map(async (r) => (await sub.open(r.body)).kind));
  expect(kinds).toEqual(["completed", "needs_you"]);
});
