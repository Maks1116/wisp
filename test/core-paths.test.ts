import { afterEach, expect, test } from "bun:test";
import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { Transcript } from "../src/client/transcript.ts";
import { modelOption } from "../src/core/claude.ts";
import type { Event } from "../src/protocol.ts";
import { MODES, PLAN } from "./support/fake.ts";
import { type FakeCore, isEvent, startFake, tempDir, type Watched } from "./support/harness.ts";

let dir: ReturnType<typeof tempDir>;
let fakes: FakeCore[] = [];

afterEach(async () => {
  for (const fake of fakes) await fake.core.stop();
  fakes = [];
  dir[Symbol.dispose]();
});

async function start(sub = "", extra: Parameters<typeof startFake>[1] = {}): Promise<FakeCore> {
  const fake = await startFake(join(dir.path, sub), extra);
  fakes.push(fake);
  return fake;
}

async function created(c: Watched): Promise<string> {
  const { session } = await c.request({ type: "create_session", cwd: dir.path });
  await c.request({ type: "attach", session: session.id, from: 0 });
  return session.id;
}

const after = (c: Watched, seq: number) => c.events().filter((e) => e.seq > seq);
const ready = (c: Watched, seq: number) => c.waitFor(isEvent("agent_state", (e) => e.seq > seq && e.state === "ready"));

function fold(events: Event[]): Transcript {
  const view = new Transcript();
  for (const event of events) view.apply({ type: "event", session: "s", event });
  return view;
}

test("cancel while text streams records the partial text, ends the turn cancelled, and the next prompt works", async () => {
  dir = tempDir();
  const fake = await start();
  const c = await fake.client();
  const id = await created(c);
  const { seq } = await c.request({ type: "prompt", session: id, text: "hang" });
  await c.waitFor((u) => u.type === "delta");
  await c.request({ type: "cancel", session: id });
  await ready(c, seq);
  expect(after(c, seq).map((e) => e.type)).toEqual([
    "session_titled",
    "agent_state",
    "agent_model",
    "agent_mode",
    "agent_state",
    "cancel_requested",
    "message",
    "turn_ended",
    "agent_state",
  ]);
  expect(after(c, seq).find((e) => e.type === "message")).toMatchObject({ text: "thinking forever" });
  expect(after(c, seq).find((e) => e.type === "turn_ended")).toMatchObject({ reason: "cancelled" });
  const next = await c.request({ type: "prompt", session: id, text: "hello" });
  await ready(c, next.seq);
  expect(after(c, next.seq).find((e) => e.type === "turn_ended")).toMatchObject({ reason: "completed" });
  const view = fold(c.events());
  expect(view.turns.map((t) => [t.ended?.reason, t.items.map((i) => i.kind === "message" && i.text)])).toEqual([
    ["cancelled", ["thinking forever"]],
    ["completed", ["Hello"]],
  ]);
});

test("a core that dies during a turn: the next core replays the log, the agent is idle, and the next prompt resumes", async () => {
  dir = tempDir();
  const first = await start("one");
  const c = await first.client();
  const id = await created(c);
  await c.request({ type: "prompt", session: id, text: "hang" });
  await c.waitFor((u) => u.type === "delta");
  // Copy the files while the turn runs, as a crash would leave them.
  const copied = join(dir.path, "two", "data", "sessions");
  mkdirSync(copied, { recursive: true });
  for (const name of [`${id}.jsonl`, `${id}.json`])
    copyFileSync(join(first.data, "sessions", name), join(copied, name));
  const stored = c.events().length;

  const second = await start("two");
  const d = await second.client();
  const [info] = (await d.request({ type: "list_sessions" })).sessions;
  expect(info!.agents[0]).toMatchObject({ state: "idle", waiting: false });
  await d.request({ type: "attach", session: id, from: 0 });
  await d.waitFor(isEvent("agent_state", (e) => e.seq >= stored && e.state === "idle"));
  expect(
    d
      .events()
      .slice(stored)
      .map((e) => [e.type, e.by.kind]),
  ).toEqual([
    ["turn_ended", "core"],
    ["agent_state", "core"],
  ]);
  const { seq } = await d.request({ type: "prompt", session: id, text: "hello" });
  await ready(d, seq);
  expect(second.factory.drivers[0]!.ctx.resume).toBe(`fake-${id}`);
  expect(fold(d.events()).turns.map((t) => t.ended?.reason)).toEqual(["failed", "completed"]);
});

test("leaving plan mode is a question with the plan: approving it switches the mode and the turn carries on", async () => {
  dir = tempDir();
  const fake = await start();
  const c = await fake.client();
  const id = await created(c);
  await c.request({ type: "configure_agent", session: id, mode: "plan" });
  const { seq } = await c.request({ type: "prompt", session: id, text: "planned" });
  const asked = await c.waitFor(isEvent("asked"));
  const call = after(c, seq).find((e) => e.type === "tool_call");
  expect(call).toMatchObject({ name: "ExitPlanMode", input: { plan: PLAN } });
  expect(asked).toMatchObject({ event: { call: call?.type === "tool_call" && call.call } });
  await c.request({
    type: "answer",
    session: id,
    ask: asked.type === "event" && asked.event.type === "asked" ? asked.event.ask : "",
    choice: "allow",
  });
  await ready(c, seq);
  expect(after(c, seq).flatMap((e) => (e.type === "agent_mode" ? [[e.by.kind, e.mode]] : []))).toEqual([
    ["agent", "default"],
  ]);
  expect(after(c, seq).find((e) => e.type === "tool_result")).toMatchObject({ ok: true });
  expect(
    after(c, seq)
      .filter((e) => e.type === "message")
      .map((e) => e.type === "message" && e.text),
  ).toEqual(["Done as planned."]);
  expect((await c.request({ type: "list_sessions" })).sessions[0]!.agents[0]!.mode).toBe("default");
});

test("keeping on planning rejects the question: the mode stays plan and the turn ends", async () => {
  dir = tempDir();
  const fake = await start();
  const c = await fake.client();
  const id = await created(c);
  await c.request({ type: "configure_agent", session: id, mode: "plan" });
  const { seq } = await c.request({ type: "prompt", session: id, text: "planned" });
  const asked = await c.waitFor(isEvent("asked"));
  await c.request({
    type: "answer",
    session: id,
    ask: asked.type === "event" && asked.event.type === "asked" ? asked.event.ask : "",
    choice: "reject",
  });
  await ready(c, seq);
  expect(after(c, seq).some((e) => e.type === "agent_mode" && e.mode === "default")).toBe(false);
  expect(after(c, seq).find((e) => e.type === "tool_result")).toMatchObject({ ok: false });
  expect(after(c, seq).find((e) => e.type === "turn_ended")).toMatchObject({ reason: "completed" });
  expect((await c.request({ type: "list_sessions" })).sessions[0]!.agents[0]!.mode).toBe("plan");
});

test("a compaction is recorded with its trigger and sizes, and the context after it follows", async () => {
  dir = tempDir();
  const fake = await start();
  const c = await fake.client();
  const id = await created(c);
  const { seq } = await c.request({ type: "prompt", session: id, text: "compact" });
  await ready(c, seq);
  expect(after(c, seq).find((e) => e.type === "compacted")).toMatchObject({
    agent: "a1",
    auto: false,
    tokensBefore: 25652,
    tokensAfter: 7099,
  });
  expect(after(c, seq).find((e) => e.type === "agent_context")).toMatchObject({
    usedTokens: 21763,
    windowTokens: 1000000,
    compactAt: 967000,
  });
  expect(fold(c.events()).agents.a1!.context).toEqual({ usedTokens: 21763, windowTokens: 1000000, compactAt: 967000 });
});

test("the model stays as chosen after the backend names what it resolved to", async () => {
  dir = tempDir();
  const fake = await start();
  const c = await fake.client();
  const id = await created(c);
  await c.request({ type: "configure_agent", session: id, model: "fast" });
  const { seq } = await c.request({ type: "prompt", session: id, text: "hello" });
  await ready(c, seq);
  const models = c.events().flatMap((e) => (e.type === "agent_model" ? [[e.by.kind, e.model, e.resolved]] : []));
  expect(models).toEqual([
    ["user", "fast", undefined],
    ["agent", "fast", "fake-3"],
  ]);
  expect((await c.request({ type: "list_sessions" })).sessions[0]!.agents[0]).toMatchObject({
    model: "fast",
    resolved: "fake-3",
  });
  expect(fold(c.events()).agents.a1).toMatchObject({ model: "fast", resolved: "fake-3" });
});

test("welcome names each backend's modes, so a face can show a mode before it opens a picker", async () => {
  dir = tempDir();
  const fake = await start("", { modes: { claude: MODES } });
  const c = await fake.client();
  expect(c.welcome.modes).toEqual({ claude: MODES });
});

test("a model the backend lists below the main ones keeps its overflow mark", () => {
  const base = {
    value: "claude-opus-4-8",
    displayName: "Opus 4.8",
    description: "d",
    supportedEffortLevels: ["low" as const],
  };
  expect(modelOption({ ...base, overflow: true } as never)).toEqual({
    id: "claude-opus-4-8",
    name: "Opus 4.8",
    description: "d",
    efforts: ["low"],
    overflow: true,
  });
  expect(modelOption(base)).toEqual({ id: "claude-opus-4-8", name: "Opus 4.8", description: "d", efforts: ["low"] });
});

test("a backend that starts a turn on its own (a background task finished) gets a turn of its own in the log", async () => {
  dir = tempDir();
  const fake = await start();
  const c = await fake.client();
  const id = await created(c);
  const { seq } = await c.request({ type: "prompt", session: id, text: "background" });
  const woke = await c.waitFor(isEvent("prompt", (e) => e.seq > seq));
  expect(woke).toMatchObject({ event: { by: { kind: "agent", agent: "a1" }, text: "Background task done: count" } });
  await ready(c, woke.type === "event" ? woke.event.seq : 0);
  const view = fold(c.events());
  expect(
    view.turns.map((t) => [t.by.kind, t.ended?.reason, t.items.map((i) => (i.kind === "message" ? i.text : i.kind))]),
  ).toEqual([
    ["user", "completed", ["tool"]],
    ["agent", "completed", ["It counted 3."]],
  ]);
  expect(view.turns[0]!.items[0]).toMatchObject({ kind: "tool", children: [{ kind: "message", text: "3" }] });
  await expect(c.request({ type: "prompt", session: id, text: "hello" })).resolves.toMatchObject({ type: "prompted" });
});
