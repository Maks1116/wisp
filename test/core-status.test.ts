import { afterEach, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { Transcript } from "../src/client/transcript.ts";
import type { SessionInfo } from "../src/protocol.ts";
import { LIMITS } from "./support/fake.ts";
import { type FakeCore, isEvent, startFake, tempDir, type Watched } from "./support/harness.ts";

let dir: ReturnType<typeof tempDir>;
let fake: FakeCore;

afterEach(async () => {
  await fake.core.stop();
  dir[Symbol.dispose]();
});

async function setup() {
  dir = tempDir();
  fake = await startFake(dir.path);
}

async function turn(c: Watched, session: string, text: string) {
  const { seq } = await c.request({ type: "prompt", session, text });
  await c.waitFor(isEvent("agent_state", (e) => e.seq > seq && e.state === "ready"));
}

const shapes = (c: Watched) =>
  c.statuses.flatMap((s) =>
    s.type === "session" ? [s.session.agents.map((a) => `${a.state}${a.waiting ? "?" : ""}`).join(",")] : [],
  );

test("every client is told when a session is created and when its state or waiting changes", async () => {
  await setup();
  const a = await fake.client();
  const b = await fake.client();
  const { session } = await a.request({ type: "create_session", cwd: dir.path });
  await a.request({ type: "attach", session: session.id, from: 0 });
  const { seq } = await a.request({ type: "prompt", session: session.id, text: "write" });
  await a.waitFor(isEvent("asked"));
  await Bun.sleep(5);
  const pushed = b.statuses.at(-1);
  expect(pushed?.type === "session" && pushed.session.agents[0]).toMatchObject({ state: "working", waiting: true });
  expect((await a.request({ type: "list_sessions" })).sessions[0]!.agents[0]!.waiting).toBe(true);
  await a.request({ type: "answer", session: session.id, ask: "q1", choice: "allow" });
  await a.waitFor(isEvent("agent_state", (e) => e.seq > seq && e.state === "ready"));
  await Bun.sleep(5);
  expect(shapes(b)).toEqual(["idle", "idle", "starting", "working?", "ready"]);
  expect(b.statuses.map((s) => s.type === "session" && s.session.title).slice(0, 2)).toEqual(["", "write"]);
  expect(shapes(a)).toEqual(shapes(b));
  expect(b.statuses[0]).toMatchObject({ type: "session", session: { id: session.id, cwd: dir.path } });
});

test("a turn that changes no state pushes nothing. Messages alone do not count", async () => {
  await setup();
  const c = await fake.client();
  const { session } = await c.request({ type: "create_session", cwd: dir.path });
  await c.request({ type: "attach", session: session.id, from: 0 });
  await turn(c, session.id, "hello");
  await Bun.sleep(5);
  const before = c.statuses.length;
  await turn(c, session.id, "count 20");
  await Bun.sleep(5);
  const infos = c.statuses.slice(before).map((s) => (s as { session: SessionInfo }).session.agents[0]!.state);
  expect(infos).toEqual(["working", "ready"]);
});

test("context use is recorded after the turn and shown per agent", async () => {
  await setup();
  const c = await fake.client();
  const { session } = await c.request({ type: "create_session", cwd: dir.path });
  await c.request({ type: "attach", session: session.id, from: 0 });
  await turn(c, session.id, "context");
  const t = new Transcript();
  for (const u of c.seen) t.apply(u);
  expect(t.agents.a1!.context).toEqual({ usedTokens: 20744, windowTokens: 1000000 });
});

test("limits go to every client when they change, and to a new client right after welcome", async () => {
  await setup();
  const a = await fake.client();
  const { session } = await a.request({ type: "create_session", cwd: dir.path });
  await a.request({ type: "attach", session: session.id, from: 0 });
  expect(a.limits).toEqual({});
  await turn(a, session.id, "limits");
  await turn(a, session.id, "limits");
  await Bun.sleep(5);
  expect(a.limits).toEqual({ claude: LIMITS });
  expect(a.statuses.filter((s) => s.type === "limits")).toEqual([
    { type: "limits", backend: "claude", profile: "default", windows: LIMITS, at: expect.any(Number) },
  ]);
  const b = await fake.client();
  await b.request({ type: "list_sessions" });
  expect(b.limits).toEqual({ claude: LIMITS });
});

test("a tool result can carry an image stored beside the log", async () => {
  await setup();
  const c = await fake.client();
  const { session } = await c.request({ type: "create_session", cwd: dir.path });
  await c.request({ type: "attach", session: session.id, from: 0 });
  await turn(c, session.id, "image");
  const result = c.events().find((e) => e.type === "tool_result");
  const image = result?.type === "tool_result" ? result.images?.[0] : undefined;
  expect(image).toMatchObject({ mime: "image/png", width: 2, height: 2 });
  expect(image!.path.startsWith(fake.data)).toBe(true);
  expect(existsSync(image!.path)).toBe(true);
  expect(
    Buffer.from(await Bun.file(image!.path).bytes())
      .subarray(1, 4)
      .toString(),
  ).toBe("PNG");
});

test("a call refused by a rule carries denied, and the transcript shows it", async () => {
  await setup();
  const c = await fake.client();
  const { session } = await c.request({ type: "create_session", cwd: dir.path });
  await c.request({ type: "attach", session: session.id, from: 0 });
  await turn(c, session.id, "denied");
  const t = new Transcript();
  for (const u of c.seen) t.apply(u);
  expect(t.turns[0]!.items[0]).toMatchObject({
    kind: "tool",
    result: { ok: false, denied: { reason: "Bash(rm:*) is denied" } },
  });
});

test("context use is recorded during a turn each time it changes, not only at its end", async () => {
  await setup();
  const c = await fake.client();
  const { session } = await c.request({ type: "create_session", cwd: dir.path });
  await c.request({ type: "attach", session: session.id, from: 0 });
  await turn(c, session.id, "growing");
  const sizes = c.events().flatMap((e): (number | string)[] => {
    if (e.type === "agent_context") return [e.usedTokens];
    if (e.type === "turn_ended") return ["end"];
    return [];
  });
  expect(sizes).toEqual([21000, 23500, "end"]);
  const view = new Transcript();
  const shown: number[] = [];
  for (const event of c.events()) {
    view.apply({ type: "event", session: session.id, event });
    if (event.type === "message") shown.push(view.agents.a1!.context!.usedTokens);
  }
  expect(shown).toEqual([21000, 23500]);
});
