import { afterEach, expect, test } from "bun:test";
import { Transcript } from "../src/client/transcript.ts";
import { type FakeCore, isEvent, startFake, tempDir } from "./support/harness.ts";

let dir: ReturnType<typeof tempDir>;
let fake: FakeCore;

afterEach(async () => {
  await fake.core.stop();
  dir[Symbol.dispose]();
});

const view = (t: Transcript) => ({ cwd: t.cwd, title: t.title, turns: t.turns, agents: t.agents });

test("folding live (with deltas) and folding the replayed log give the same transcript", async () => {
  dir = tempDir();
  fake = await startFake(dir.path);
  const live = await fake.client();
  const { session } = await live.request({ type: "create_session", cwd: dir.path });
  await live.request({ type: "attach", session: session.id, from: 0 });
  const run = async (text: string, act?: () => Promise<unknown>) => {
    const { seq } = await live.request({ type: "prompt", session: session.id, text });
    await act?.();
    await live.waitFor(isEvent("agent_state", (e) => e.seq > seq && (e.state === "ready" || e.state === "failed")));
  };
  await run("hello");
  await run("nested");
  await run("write", async () => {
    const asked = await live.waitFor(isEvent("asked", (e) => e.ask === "q3"));
    if (asked.type === "event" && asked.event.type === "asked")
      await live.request({ type: "answer", session: session.id, ask: asked.event.ask, choice: "allow" });
  });
  await run("hang", async () => {
    await live.waitFor((u) => u.type === "delta" && u.text === "thinking forever");
    await live.request({ type: "cancel", session: session.id });
  });
  await run("die");

  const later = await fake.client();
  await later.request({ type: "attach", session: session.id, from: 0 });
  await later.waitFor((u) => u.type === "event" && u.event.seq === live.events().at(-1)!.seq);

  const folded = new Transcript();
  for (const u of live.seen) folded.apply(u);
  const replayed = new Transcript();
  for (const u of later.seen) replayed.apply(u);
  expect(live.seen.some((u) => u.type === "delta")).toBe(true);
  expect(later.seen.some((u) => u.type === "delta")).toBe(false);
  expect(view(folded)).toEqual(view(replayed));

  const [hello, nested, write, hang, die] = folded.turns;
  expect(hello!.items).toEqual([{ kind: "message", id: "m1", text: "Hello", done: true }]);
  expect(nested!.items[0]).toMatchObject({
    kind: "tool",
    call: "t2",
    result: { ok: true },
    children: [{ kind: "thinking" }, { kind: "message", text: "found it" }],
  });
  expect(write!.items.map((i) => i.kind)).toEqual(["tool", "question", "message"]);
  expect(write!.items[1]).toMatchObject({ answer: "allow" });
  expect(hang!).toMatchObject({ cancelRequested: true, ended: { reason: "cancelled" } });
  expect(hang!.items).toEqual([{ kind: "message", id: "m4", text: "thinking forever", done: true }]);
  expect(die!.ended).toMatchObject({ reason: "failed" });
  expect(die!.items).toEqual([{ kind: "message", id: "m5", text: "about to", done: true }]);
  expect(live.events().filter((e) => e.type === "agent_model")).toHaveLength(1);
  expect(folded.agents.a1).toMatchObject({ state: "failed", model: "fake-1", usage: { input: 12, output: 20 } });
});

test("a delta shows as partial text until its message arrives", () => {
  const t = new Transcript();
  const ev = (seq: number, body: object) => ({
    type: "event" as const,
    session: "s",
    event: { seq, at: 0, by: { kind: "core" as const }, ...body } as never,
  });
  t.apply(ev(0, { type: "agent_added", agent: "a1", backend: "claude" }));
  t.apply(ev(1, { type: "prompt", agent: "a1", text: "hi" }));
  t.apply({ type: "delta", session: "s", agent: "a1", id: "m", kind: "message", text: "He" });
  t.apply({ type: "delta", session: "s", agent: "a1", id: "m", kind: "message", text: "y" });
  expect(t.turns[0]!.items).toEqual([{ kind: "message", id: "m", text: "Hey", done: false }]);
  t.apply(ev(2, { type: "message", agent: "a1", id: "m", text: "Hey!" }));
  expect(t.turns[0]!.items).toEqual([{ kind: "message", id: "m", text: "Hey!", done: true }]);
});
