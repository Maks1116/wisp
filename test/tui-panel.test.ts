import { expect, test } from "bun:test";
import { CoreError } from "../src/client/connection.ts";
import type { ModelOption } from "../src/protocol.ts";
import type { Backend, Change } from "../src/tui/backend.ts";
import { handle } from "../src/tui/input.ts";
import { key, type Input } from "../src/tui/keys.ts";
import { runPicker } from "../src/tui/pickers.ts";
import type { Effect, State } from "../src/tui/state.ts";
import { geometry } from "../src/tui/views/frame.ts";
import { HOME, feed, opened, session, shot, testState } from "./support/tui.ts";

const MODELS: ModelOption[] = [
  { id: "default", name: "Default", description: "Sonnet 5.5 · the default", efforts: ["low", "medium", "high"], resolved: "claude-sonnet-5-5" },
  { id: "opus", name: "Opus", description: "Opus 5.5 · the most capable, for complex work", efforts: ["low", "medium", "high"], resolved: "claude-opus-5-5" },
  { id: "sonnet", name: "Sonnet", description: "Sonnet 5.5 · fast and capable", efforts: ["low", "medium", "high"], resolved: "claude-sonnet-5-5" },
  { id: "haiku", name: "Haiku", description: "Haiku 5.5 · the fastest, for quick answers", efforts: [], resolved: "claude-haiku-5-5" },
  { id: "claude-opus-4-1-20250805", name: "Opus 4.1", description: "an older Opus", efforts: [] },
  { id: "claude-sonnet-4-5-20250929", name: "Sonnet 4.5", description: "an older Sonnet", efforts: ["low", "high"] },
];
const MODES = [
  { id: "default", name: "Ask", description: "asks before edits" },
  { id: "acceptEdits", name: "accept edits", description: "edits without asking" },
  { id: "plan", name: "plan", description: "plans first" },
];

/** Answers as the core does: a change is recorded as the agent's events. */
function fakeBackend(state: State) {
  const calls: Change[] = [];
  let refuse: CoreError | undefined;
  const backend: Backend = {
    options: async () => ({
      models: MODELS,
      modes: MODES,
      commands: [
        { name: "compact", description: "summarise the conversation to free context" },
        { name: "review", description: "review a pull request", argumentHint: "<pr>" },
        { name: "model", description: "the backend's own model command" },
      ],
    }),
    configure: async (id, change) => {
      if (refuse) throw refuse;
      calls.push(change);
      if (change.model !== undefined) feed(state, id, [{ type: "agent_model", agent: "a1", model: change.model }]);
      if (change.effort !== undefined) feed(state, id, [{ type: "agent_effort", agent: "a1", effort: change.effort }]);
      if (change.mode !== undefined) feed(state, id, [{ type: "agent_mode", agent: "a1", mode: change.mode }]);
    },
  };
  return { backend, calls, refuse: (e?: CoreError) => (refuse = e) };
}

/** Sends input and runs the picker effects it asks for, as the link would. */
async function send(state: State, backend: Backend, input: Input): Promise<Effect[]> {
  const effects = handle(state, input);
  for (const e of effects)
    if (e.kind === "load" || e.kind === "configure" || e.kind === "cycleMode") await runPicker(state, e, backend, async () => state.open ?? "none");
  return effects;
}
const press = (name: string, mods = {}) => ({ type: "key" as const, key: key(name, mods) });
const typeText = async (state: State, backend: Backend, text: string) => {
  for (const c of text) await send(state, backend, { type: "key", key: key(c === " " ? "space" : c, { text: c }) });
};

function sessionState(width = 100, height = 24) {
  const state = testState(width, height);
  opened(state, session("s1", `${HOME}/x`, "tidy", 1), "claude-sonnet-5-5");
  feed(state, "s1", [
    { type: "prompt", agent: "a1", text: "hello" },
    { type: "message", agent: "a1", id: "m1", text: "Hi." },
    { type: "turn_ended", agent: "a1", reason: "completed", usage: { input: 3, output: 5, cacheRead: 0, cacheWrite: 0, costUsd: 0.001, durationMs: 900 } },
  ]);
  return state;
}

test("/model and enter opens the model picker under the prompt, the current one marked and selected", async () => {
  const state = sessionState();
  const { backend, calls } = fakeBackend(state);
  await typeText(state, backend, "/model");
  expect(state.panel?.kind).toBe("slash");
  await send(state, backend, press("enter"));
  expect(state.panel?.kind).toBe("model");
  expect(state.editor.text).toBe("");
  const s = shot(state);
  expect(s.text).toMatchSnapshot();
  expect(s.text).toContain("Sonnet 5.5   fast and capable");
  expect(s.text).not.toContain("·");
  expect(s.text).not.toContain("Opus 4.1");
  expect(s.grid.roleOf("Sonnet    Sonnet")).toBe("onAccent/accent");
  expect(s.grid.roleOf("✓")).toBe("onAccent/accent");
  expect(s.grid.roleOf("Opus 5.5")).toBe("textMute");
  expect(s.grid.roleOf("default  low")).toBe("accent");
  const g = geometry(state);
  expect(s.grid.rows()[g.panel!.y]!.slice(27, 30)).toBe("├──");
  await send(state, backend, press("down"));
  expect(shot(state).text).not.toContain("effort");
  await send(state, backend, press("up"));
  await send(state, backend, press("up"));
  await send(state, backend, press("right"));
  await send(state, backend, press("right"));
  await send(state, backend, press("enter"));
  expect(calls).toEqual([{ model: "opus", effort: "medium" }]);
  expect(state.panel).toBeUndefined();
  expect(state.notice?.text).toBe("model: Opus, effort: medium");
  expect(shot(state).line(23)).toContain(" opus ");
  await send(state, backend, press("p", { alt: true }));
  expect(shot(state).grid.roleOf("medium")).toBe("accent");
  await send(state, backend, press("left"));
  await send(state, backend, press("left"));
  await send(state, backend, press("enter"));
  expect(calls.at(-1)).toEqual({ effort: null });
});

test("a refused change: turn_running asks to wait, any other shows the core's reason", async () => {
  const state = sessionState();
  const { backend, refuse } = fakeBackend(state);
  refuse(new CoreError("turn_running", "a1 is still working"));
  await send(state, backend, press("p", { alt: true }));
  await send(state, backend, press("up"));
  await send(state, backend, press("enter"));
  expect(state.notice).toMatchObject({ text: "the model changes after this turn", role: "warn" });
  refuse(new CoreError("bad_request", "Claude Code does not offer the model opus"));
  await send(state, backend, press("p", { alt: true }));
  await send(state, backend, press("up"));
  await send(state, backend, press("enter"));
  expect(state.notice).toMatchObject({ text: "could not change the model", detail: "Claude Code does not offer the model opus" });
});

test("typing filters the list, older model ids only show when matched, the prompt comes back after", async () => {
  const state = sessionState();
  const { backend } = fakeBackend(state);
  state.editor = { text: "half a thought", cursor: 14 };
  await send(state, backend, press("p", { alt: true }));
  expect(state.editor.text).toBe("");
  await typeText(state, backend, "op");
  expect(shot(state).text).toMatchSnapshot();
  expect(shot(state).text).toContain("Opus 4.1");
  await send(state, backend, press("backspace"));
  await send(state, backend, press("backspace"));
  await typeText(state, backend, "fastest");
  expect(shot(state).text).toContain("1 of 6");
  await send(state, backend, press("escape"));
  expect(state.panel).toBeUndefined();
  expect(state.editor.text).toBe("half a thought");
});

test("typing / lists wisp's commands, then the backend's; enter runs ours and inserts theirs", async () => {
  const state = sessionState();
  const { backend } = fakeBackend(state);
  await typeText(state, backend, "/");
  const s = shot(state);
  expect(s.text).toMatchSnapshot();
  expect(state.panel!.rows!.map((r) => r.label)).toEqual(["/model", "/mode", "/rename", "/new", "/keys", "/sidebar", "/quit", "/compact", "/review"]);
  await typeText(state, backend, "com");
  await send(state, backend, press("enter"));
  expect(state.panel).toBeUndefined();
  expect(state.editor.text).toBe("/compact ");
  state.editor = { text: "", cursor: 0 };
  await typeText(state, backend, "/ne");
  await send(state, backend, press("enter"));
  expect(state.open).toBeUndefined();
  expect(state.editor.text).toBe("");
});

test("an unknown /command is sent as text; escape keeps the text and the list stays closed", async () => {
  const state = sessionState();
  const { backend } = fakeBackend(state);
  await typeText(state, backend, "/frobnicate");
  expect(shot(state).text).toContain("no command matches   enter sends the text as it is");
  const effects = await send(state, backend, press("enter"));
  expect(effects).toEqual([{ kind: "prompt", session: "s1", cwd: state.newCwd, text: "/frobnicate" }]);
  await typeText(state, backend, "/re");
  await send(state, backend, press("escape"));
  expect(state.panel).toBeUndefined();
  expect(state.editor.text).toBe("/re");
  await send(state, backend, press("backspace"));
  expect(state.panel?.kind).toBe("slash");
});

test("permission mode: shift+tab cycles it, a picker lists it, and the status line shows it unless default", async () => {
  const state = sessionState();
  const { backend, calls } = fakeBackend(state);
  await send(state, backend, press("tab", { shift: true }));
  expect(calls).toEqual([{ mode: "acceptEdits" }]);
  expect(state.notice?.text).toBe("mode: accept edits");
  let s = shot(state);
  expect(s.line(23)).toContain(" accept edits ");
  expect(s.grid.roleOf(" accept edits ")).toBe("onAccent/warn");
  await send(state, backend, press("m", { alt: true }));
  expect(state.panel?.kind).toBe("mode");
  expect(state.panel?.selected).toBe(1);
  await send(state, backend, press("down"));
  await send(state, backend, press("enter"));
  s = shot(state);
  expect(s.grid.roleOf(" plan ")).toBe("onAccent/info");
  await send(state, backend, press("tab", { shift: true }));
  expect(calls.at(-1)).toEqual({ mode: "default" });
  expect(shot(state).line(23)).not.toContain("plan");
});

test("clicks: the model pill opens the picker, a row chooses, the wheel moves, outside closes", async () => {
  const state = sessionState();
  const { backend, calls } = fakeBackend(state);
  const pill = shot(state).line(23).indexOf("sonnet-5-5");
  await send(state, backend, { type: "mouse", button: "left", release: false, x: pill + 2, y: 23 });
  expect(state.panel?.kind).toBe("model");
  const g = geometry(state);
  await send(state, backend, { type: "mouse", button: "wheelDown", release: false, x: 40, y: g.panel!.y + 3 });
  expect(state.panel!.selected).toBe(3);
  await send(state, backend, { type: "mouse", button: "left", release: false, x: 40, y: g.panel!.y + 3 });
  expect(calls).toEqual([{ model: "opus" }]);
  await send(state, backend, press("p", { alt: true }));
  await send(state, backend, { type: "mouse", button: "left", release: false, x: 40, y: 2 });
  expect(state.panel).toBeUndefined();
});

test("the picker on a narrow terminal, capped in height and scrolled to the selection", async () => {
  const state = sessionState(40, 14);
  const { backend } = fakeBackend(state);
  state.settings.layout.panelMaxRows = 2;
  await typeText(state, backend, "/");
  for (let i = 0; i < 4; i++) await send(state, backend, press("down"));
  expect(shot(state).text).toMatchSnapshot();
  expect(state.panel!.top).toBe(3);
});

test("a turn that never reached the model shows no end line", () => {
  const state = testState(80, 12, { layout: { sidebarShown: false } });
  opened(state, session("s1", `${HOME}/x`, "x", 1));
  feed(state, "s1", [
    { type: "prompt", agent: "a1", text: "/model" },
    { type: "message", agent: "a1", id: "m1", text: "Usage: /model <name>" },
    { type: "turn_ended", agent: "a1", reason: "completed", usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costUsd: 0, durationMs: 4 } },
  ]);
  const rows = shot(state).grid.rows().map((r) => r.trimEnd());
  expect(rows.slice(0, 4)).toEqual(["  ada  /model", "", " Usage: /model <name>", ""]);
  expect(shot(state).text).not.toContain("0.0s");
});

test("leaving plan mode shows the plan as Markdown and asks to approve it or keep planning", () => {
  const state = testState(80, 30, { layout: { sidebarShown: false, expandLines: 6 } });
  opened(state, session("s1", `${HOME}/x`, "x", 1));
  const plan = ["# Plan", "", "1. **Read** the config", "2. Write the loader", ...Array.from({ length: 10 }, (_, i) => `- step ${i + 3}`)].join("\n");
  feed(state, "s1", [
    { type: "prompt", agent: "a1", text: "plan it" },
    { type: "tool_call", agent: "a1", call: "c1", name: "ExitPlanMode", title: "ExitPlanMode", input: { plan, planFilePath: "/p.md" } },
    {
      type: "asked",
      agent: "a1",
      ask: "q1",
      call: "c1",
      title: "ExitPlanMode",
      choices: [
        { id: "allow", label: "Allow", kind: "allow" },
        { id: "reject", label: "Reject", kind: "reject" },
      ],
    },
  ]);
  const s = shot(state);
  expect(s.text).toMatchSnapshot();
  expect(s.text).toContain("Read the config");
  expect(s.text).not.toContain("**");
  expect(s.text).toContain("more lines");
  expect(s.text).toContain("│ y approve the plan   n keep planning");
  expect(s.line(28)).toContain("y approve the plan   n keep planning");
});
