import type { CoreError } from "../../src/client/connection.ts";
import type { ModelOption } from "../../src/protocol.ts";
import type { Backend, Change } from "../../src/tui/backend.ts";
import { handle } from "../../src/tui/input.ts";
import { type Input, key } from "../../src/tui/keys.ts";
import { runPicker } from "../../src/tui/pickers.ts";
import type { Effect, State } from "../../src/tui/state.ts";
import { feed, HOME, opened, session, testState } from "./tui.ts";

export const MODELS: ModelOption[] = [
  {
    id: "default",
    name: "Default",
    description: "Sonnet 5.5 · the default",
    efforts: ["low", "medium", "high"],
    resolved: "claude-sonnet-5-5",
  },
  {
    id: "opus",
    name: "Opus",
    description: "Opus 5.5 · the most capable, for complex work",
    efforts: ["low", "medium", "high"],
    resolved: "claude-opus-5-5",
  },
  {
    id: "sonnet",
    name: "Sonnet",
    description: "Sonnet 5.5 · fast and capable",
    efforts: ["low", "medium", "high"],
    resolved: "claude-sonnet-5-5",
  },
  {
    id: "haiku",
    name: "Haiku",
    description: "Haiku 5.5 · the fastest, for quick answers",
    efforts: [],
    resolved: "claude-haiku-5-5",
  },
  { id: "claude-opus-4-1-20250805", name: "Opus 4.1", description: "an older Opus", efforts: [], overflow: true },
  {
    id: "claude-sonnet-4-5-20250929",
    name: "Sonnet 4.5",
    description: "an older Sonnet",
    efforts: ["low", "high"],
    overflow: true,
  },
];
export const MODES = [
  { id: "default", name: "Ask", description: "asks before edits" },
  { id: "acceptEdits", name: "accept edits", description: "edits without asking" },
  { id: "plan", name: "plan", description: "plans first" },
];

/** Answers as the core does: a change is recorded as the agent's events. */
export function fakeBackend(state: State, models = MODELS) {
  const calls: Change[] = [];
  const refreshed: string[] = [];
  let refuse: CoreError | undefined;
  const backend: Backend = {
    options: async () => ({
      models,
      modes: MODES,
      commands: [
        { name: "compact", description: "summarise the conversation to free context" },
        { name: "review", description: "review a pull request", argumentHint: "<pr>" },
        { name: "model", description: "the backend's own model command" },
        { name: "clear", description: "the backend's own clear command" },
      ],
    }),
    configure: async (id, change) => {
      if (refuse) throw refuse;
      calls.push(change);
      if (change.model !== undefined) feed(state, id, [{ type: "agent_model", agent: "a1", model: change.model }]);
      if (change.effort !== undefined) feed(state, id, [{ type: "agent_effort", agent: "a1", effort: change.effort }]);
      if (change.mode !== undefined) feed(state, id, [{ type: "agent_mode", agent: "a1", mode: change.mode }]);
      if (change.ultracode !== undefined)
        feed(state, id, [{ type: "agent_ultracode", agent: "a1", on: change.ultracode }]);
    },
    refreshProfile: async (profile) => void refreshed.push(profile),
  };
  return { backend, calls, refreshed, refuse: (e?: CoreError) => (refuse = e) };
}

/** Sends input and runs the picker effects it asks for, as the link would. */
export async function send(state: State, backend: Backend, input: Input): Promise<Effect[]> {
  const effects = handle(state, input);
  for (const e of effects)
    if (e.kind === "load" || e.kind === "configure" || e.kind === "cycleMode")
      await runPicker(state, e, backend, async () => state.open ?? "none");
  return effects;
}
export const press = (name: string, mods = {}) => ({ type: "key" as const, key: key(name, mods) });
export const typeText = async (state: State, backend: Backend, text: string) => {
  for (const c of text) await send(state, backend, { type: "key", key: key(c === " " ? "space" : c, { text: c }) });
};

export function sessionState(width = 100, height = 24) {
  const state = testState(width, height);
  opened(state, session("s1", `${HOME}/x`, "tidy", 1), "sonnet");
  state.modes = { claude: MODES };
  feed(state, "s1", [
    { type: "agent_model", agent: "a1", model: "sonnet", resolved: "claude-sonnet-5-5" },
    { type: "prompt", agent: "a1", text: "hello" },
    { type: "message", agent: "a1", id: "m1", text: "Hi." },
    {
      type: "turn_ended",
      agent: "a1",
      reason: "completed",
      usage: { input: 3, output: 5, cacheRead: 0, cacheWrite: 0, costUsd: 0.001, durationMs: 900 },
    },
  ]);
  return state;
}
