import { afterEach, expect, test } from "bun:test";
import { Transcript } from "../src/client/transcript.ts";
import type { Event } from "../src/protocol.ts";
import { FAKE_QUESTIONS } from "./support/fake.ts";
import { type FakeCore, isEvent, startFake, tempDir, type Watched } from "./support/harness.ts";

/** The event an update carries. */
async function eventOf<T extends Event["type"]>(
  c: Watched,
  type: T,
  test?: (e: Extract<Event, { type: T }>) => boolean,
) {
  const u = await c.waitFor(isEvent(type, test as never));
  return (u as unknown as { event: Extract<Event, { type: T }> }).event;
}

let dir: ReturnType<typeof tempDir>;
let fake: FakeCore | undefined;

afterEach(async () => {
  await fake?.core.stop();
  fake = undefined;
  dir[Symbol.dispose]();
});

test("the agent's questions are answered by label or in words, checked by the core, and kept in the log", async () => {
  dir = tempDir();
  fake = await startFake(dir.path);
  const c = await fake.client();
  const { session } = await c.request({ type: "create_session", cwd: dir.path });
  await c.request({ type: "attach", session: session.id, from: 0 });
  await c.request({ type: "prompt", session: session.id, text: "question" });
  const asked = await eventOf(c, "asked");
  expect(asked).toMatchObject({ questions: FAKE_QUESTIONS, choices: [{ id: "dismiss", kind: "reject" }] });
  const answer = (answers: unknown) =>
    c.request({ type: "answer", session: session.id, ask: asked.ask, choice: "answer", answers } as never);
  await expect(answer([{ picked: ["Green"] }, { picked: ["Small"] }])).rejects.toMatchObject({ code: "bad_request" });
  await expect(answer([{ picked: ["Blue", "Red"] }, { picked: ["Small"] }])).rejects.toMatchObject({
    code: "bad_request",
  });
  await expect(answer([{ picked: ["Blue"] }])).rejects.toMatchObject({ code: "bad_request" });
  // A reply in the prompt while the questions wait answers nothing: it waits behind the turn.
  await c.request({ type: "prompt", session: session.id, text: "hello" });
  expect(c.events().some((e) => e.type === "answered")).toBe(false);
  await answer([{ picked: ["Red"] }, { picked: ["Small", "Large"], other: "Huge" }]);
  const said = await eventOf(c, "message", (e) => e.text.includes("Red"));
  expect(said.text).toBe("Red and Small, Large, Huge");
  const t = new Transcript();
  for (const e of c.events()) t.apply({ type: "event", session: session.id, event: e as Event });
  const q = t.turns[0]!.items.find((i) => i.kind === "question");
  expect(q).toMatchObject({
    answer: "answer",
    questions: FAKE_QUESTIONS,
    answers: [{ picked: ["Red"] }, { picked: ["Small", "Large"], other: "Huge" }],
  });
  const tool = t.turns[0]!.items.find((i) => i.kind === "tool");
  expect(tool).toMatchObject({ title: "asks: Which colour do you prefer?  +1" });
});

test("dismissed questions reach the agent as unanswered", async () => {
  dir = tempDir();
  fake = await startFake(dir.path);
  const c = await fake.client();
  const { session } = await c.request({ type: "create_session", cwd: dir.path });
  await c.request({ type: "attach", session: session.id, from: 0 });
  await c.request({ type: "prompt", session: session.id, text: "question" });
  const asked = await eventOf(c, "asked");
  await c.request({ type: "answer", session: session.id, ask: asked.ask, choice: "dismiss" });
  const said = await eventOf(c, "message");
  expect(said.text).toBe("[No preference] and [No preference]");
});
