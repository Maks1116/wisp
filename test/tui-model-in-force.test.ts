import { afterEach, expect, test } from "bun:test";
import { connect } from "../src/client/connection.ts";
import { startLink } from "../src/tui/link.ts";
import { resolve } from "../src/tui/settings.ts";
import { initialState } from "../src/tui/state.ts";
import { frame } from "../src/tui/views/frame.ts";
import { readableModel } from "../src/tui/views/status.ts";
import { type FakeCore, startFake, tempDir } from "./support/harness.ts";
import { feed, opened, session, shot, testState } from "./support/tui.ts";
import { fakeBackend, press, send } from "./support/tui-pickers.ts";

const DEFAULTS = {
  type: "agent_defaults" as const,
  backend: "claude",
  model: "default",
  resolved: "claude-opus-5-5",
  modelName: "Default (recommended)",
  effort: "high",
  mode: "plan",
  profile: "work",
};
const PROFILES = [
  { id: "default", available: true },
  { id: "work", dir: "~/.claude-work", label: "office", available: true },
];

test("a model id reads as a name", () => {
  expect(readableModel("claude-opus-5-5")).toBe("Opus 5.5");
  expect(readableModel("claude-sonnet-4-5-20250929")).toBe("Sonnet 4.5");
  expect(readableModel("claude-haiku-4")).toBe("Haiku 4");
});

test("the empty state shows the model, effort, mode and profile a new session would run with", () => {
  const state = testState(120, 20);
  state.modes = { claude: [{ id: "plan", name: "Plan", description: "" }] };
  state.profiles = PROFILES;
  expect(shot(state).line(19)).not.toContain("Opus");
  state.agentDefaults = { claude: DEFAULTS };
  const line = shot(state).line(19);
  expect(line).toContain(" Opus 5.5 high ");
  expect(line).toContain(" Plan ");
  expect(line).not.toContain("Default (recommended)");
  expect(shot(state).text).toContain(" office ");
  state.sidebar = false;
  expect(shot(state).line(19)).toContain(" office ");
});

test("default shows the listed name of the model it resolves to, and a chosen model its backend name before the list loads", async () => {
  const state = testState(120, 20);
  opened(state, session("s1", "/home/ada/x", "t", 1), "default");
  feed(state, "s1", [
    { type: "agent_model", agent: "a1", model: "default", resolved: "claude-opus-5-5", name: "Default (recommended)" },
  ]);
  expect(shot(state).line(19)).toContain(" Opus 5.5 ");
  const { backend } = fakeBackend(state, [
    { id: "default", name: "Default (recommended)", description: "", efforts: [], resolved: "claude-opus-5-5" },
    { id: "claude-opus-5-5", name: "Opus 5.5 (1M)", description: "", efforts: [] },
  ]);
  await send(state, backend, press("p", { alt: true }));
  await send(state, backend, press("escape"));
  expect(shot(state).line(19)).toContain(" Opus 5.5 (1M) ");
  feed(state, "s1", [{ type: "agent_model", agent: "a1", model: "fable", name: "Fable" }]);
  expect(shot(state).line(19)).toContain(" Fable ");
});

test("the model picker opens from the empty state with the model in force marked", async () => {
  const state = testState(120, 20);
  state.agentDefaults = { claude: { ...DEFAULTS, model: "sonnet", resolved: undefined } };
  const { backend } = fakeBackend(state);
  await send(state, backend, press("p", { alt: true }));
  expect(state.panel?.rows?.find((r) => r.current)?.id).toBe("sonnet");
});

let dir: ReturnType<typeof tempDir> | undefined;
let fake: FakeCore;
const stops: (() => unknown)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
  dir?.[Symbol.dispose]();
  dir = undefined;
});

test("agent_defaults from a real core redraws the empty state with the model pill", async () => {
  dir = tempDir();
  fake = await startFake(dir!.path, {
    baseline: async () => ({
      model: "default",
      models: [{ id: "default", name: "Default (recommended)", resolved: "claude-opus-5-5" }],
    }),
  });
  stops.push(() => fake.core.stop());
  const state = initialState(resolve({}).settings, { width: 100, height: 20 }, dir!.path, "/nowhere");
  const frames: string[] = [];
  const link = startLink(state, {
    connect: () => connect(fake.socket, "test ui"),
    changed: () => frames.push(frame(state).grid.text()),
  });
  stops.push(() => link.stop());
  for (let waited = 0; waited < 3000 && !frames.some((f) => f.includes(" Opus 5.5 ")); waited += 10)
    await Bun.sleep(10);
  expect(frames.some((f) => f.includes("No session open.") && f.includes(" Opus 5.5 "))).toBe(true);
});
