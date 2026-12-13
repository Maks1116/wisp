import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { Transcript } from "../src/client/transcript.ts";
import type { Baseline } from "../src/core/server.ts";
import type { Event } from "../src/protocol.ts";
import { type FakeCore, isEvent, startFake, tempDir } from "./support/harness.ts";

let dir: ReturnType<typeof tempDir>;
let fake: FakeCore | undefined;

afterEach(async () => {
  await fake?.core.stop();
  fake = undefined;
  dir[Symbol.dispose]();
});

/** What the fake backend says is in force with nothing chosen: its `default` entry runs fake-1. */
const BASELINE: Baseline = {
  models: [
    { id: "default", name: "Default (recommended)", resolved: "fake-1" },
    { id: "fast", name: "Fast", resolved: "fake-3" },
  ],
  model: "default",
  mode: "default",
};

function gate() {
  let open!: () => void;
  const opened = new Promise<void>((done) => (open = done));
  return { open, opened };
}

const facts = (events: Event[]) =>
  events.flatMap((e) =>
    e.type === "agent_model"
      ? [`${e.by.kind} model ${e.model} ${e.resolved ?? "-"} ${e.name ?? "-"}`]
      : e.type === "agent_mode"
        ? [`${e.by.kind} mode ${e.mode}`]
        : [],
  );

test("a new session says the model and mode a prompt would run with before any turn, as the backend reports them", async () => {
  dir = tempDir();
  fake = await startFake(join(dir.path, "core"), { baseline: async () => BASELINE });
  const c = await fake.client();
  await Bun.sleep(5);
  const { session } = await c.request({ type: "create_session", cwd: dir.path });
  expect(session.agents[0]).toMatchObject({
    model: "default",
    resolved: "fake-1",
    modelName: "Default (recommended)",
    mode: "default",
    profile: "default",
  });
  await c.request({ type: "attach", session: session.id, from: 0 });
  await c.waitFor(isEvent("agent_mode"));
  expect(facts(c.events())).toEqual(["agent model default fake-1 Default (recommended)", "agent mode default"]);
  const view = new Transcript();
  for (const event of c.events()) view.apply({ type: "event", session: session.id, event });
  expect(view.agents.a1).toMatchObject({
    model: "default",
    resolved: "fake-1",
    modelName: "Default (recommended)",
    mode: "default",
    profile: "default",
  });
});

test("a chosen model stays the one shown, with what it resolves to and its name beside it", async () => {
  dir = tempDir();
  fake = await startFake(join(dir.path, "core"), {
    baseline: async () => BASELINE,
    defaults: { model: "fast", mode: "plan" },
  });
  const c = await fake.client();
  await Bun.sleep(5);
  const { session } = await c.request({ type: "create_session", cwd: dir.path });
  await c.request({ type: "attach", session: session.id, from: 0 });
  await c.waitFor(isEvent("agent_model", (e) => e.by.kind === "agent"));
  expect(facts(c.events())).toEqual(["core model fast - -", "core mode plan", "agent model fast fake-3 Fast"]);
  expect(fake.factory.drivers[0]).toBeUndefined();
});

test("a session made before the backend answered is filled in when it does, and the empty state is pushed", async () => {
  dir = tempDir();
  const late = gate();
  fake = await startFake(join(dir.path, "core"), {
    baseline: async () => {
      await late.opened;
      return BASELINE;
    },
  });
  const c = await fake.client();
  expect(c.statuses.some((s) => s.type === "agent_defaults")).toBe(false);
  const { session } = await c.request({ type: "create_session", cwd: dir.path });
  expect(session.agents[0]!.model).toBeUndefined();
  await c.request({ type: "attach", session: session.id, from: 0 });
  late.open();
  await c.waitFor(isEvent("agent_mode"));
  expect(facts(c.events())).toEqual(["agent model default fake-1 Default (recommended)", "agent mode default"]);
  await Bun.sleep(5);
  expect(c.statuses.find((s) => s.type === "agent_defaults")).toEqual({
    type: "agent_defaults",
    backend: "claude",
    model: "default",
    resolved: "fake-1",
    modelName: "Default (recommended)",
    mode: "default",
    profile: "default",
  });
  const later = await fake.client();
  await Bun.sleep(5);
  expect(later.agentDefaults.claude?.model).toBe("default");
});

test("the backend reporting its running model does not replace the model shown", async () => {
  dir = tempDir();
  fake = await startFake(join(dir.path, "core"), { baseline: async () => BASELINE });
  const c = await fake.client();
  await Bun.sleep(5);
  const { session } = await c.request({ type: "create_session", cwd: dir.path });
  await c.request({ type: "attach", session: session.id, from: 0 });
  const { seq } = await c.request({ type: "prompt", session: session.id, text: "hello" });
  await c.waitFor(isEvent("agent_state", (e) => e.seq > seq && e.state === "ready"));
  const info = (await c.request({ type: "list_sessions" })).sessions[0]!.agents[0]!;
  expect(info.model).toBe("default");
  expect(info.resolved).toBe("fake-1");
});

test("without a baseline the profile in force is still shown", async () => {
  dir = tempDir();
  fake = await startFake(join(dir.path, "core"));
  const c = await fake.client();
  const { session } = await c.request({ type: "create_session", cwd: dir.path });
  expect(session.agents[0]!.profile).toBe("default");
});
