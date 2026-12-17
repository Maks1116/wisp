import { expect, test } from "bun:test";
import type { EventBody } from "../src/protocol.ts";
import { barStops } from "../src/tui/bar.ts";
import { handle } from "../src/tui/input.ts";
import { key } from "../src/tui/keys.ts";
import { overviewRows } from "../src/tui/overview.ts";
import { openView, type State } from "../src/tui/state.ts";
import { feed, NOW, opened, session, shot, testState } from "./support/tui.ts";

const a = "a1";
const k = (state: State, name: string, mods: Record<string, boolean> = {}) =>
  handle(state, { type: "key", key: key(name, mods) });
const call = (id: string, title: string, extra: object = {}): EventBody =>
  ({ type: "tool_call", agent: a, call: id, name: "Agent", title, input: {}, ...extra }) as EventBody;
const started = (subagent: string, description: string, extra: object = {}): EventBody =>
  ({ type: "subagent_started", agent: a, subagent, description, kind: "general-purpose", ...extra }) as EventBody;
const read = (id: string, title: string, subagent: string, done = false): EventBody[] => [
  { type: "tool_call", agent: a, call: id, name: "Read", title, input: {}, subagent } as EventBody,
  ...(done ? [{ type: "tool_result", agent: a, call: id, ok: true, text: "12 lines", subagent } as EventBody] : []),
];
const said = (id: string, text: string, subagent: string): EventBody =>
  ({ type: "message", agent: a, id, text, subagent }) as EventBody;
const ended = (subagent: string, summary: string): EventBody =>
  ({
    type: "subagent_ended",
    agent: a,
    subagent,
    outcome: "completed",
    summary,
    model: "claude-haiku-4-5",
    usage: { tokens: 18_400, toolUses: 6, durationMs: 41_000 },
  }) as EventBody;

/** Three subagents in one turn: one reading with a nested one inside, one asking, one done. */
function three(width: number, height: number, asking = true): State {
  const state = testState(width, height);
  opened(state, session("s1", "/home/ada/Projects/wisp", "Look around", NOW));
  feed(state, "s1", [
    { type: "agent_added", agent: a, backend: "claude" } as EventBody,
    { type: "agent_model", agent: a, model: "opus-4-5" } as EventBody,
    { type: "agent_mode", agent: a, mode: "default" } as EventBody,
    { type: "prompt", agent: a, text: "find where pairing, push and tickets are handled" } as EventBody,
    call("c1", "Pairing", {
      input: { prompt: "Find where pairing is handled.\nList the files and say what each does." },
    }),
    call("c2", "Push", { input: { prompt: "Find where push is handled." } }),
    call("c3", "Tickets", { input: { prompt: "Write down the ticket format." } }),
    started("p1", "Find where pairing is handled", { call: "c1" }),
    started("p2", "Find where push is handled", { call: "c2", kind: "Explore" }),
    started("p3", "Write down the ticket format", { call: "c3" }),
    ...read("r1", "Read src/client/channel.ts", "p1", true),
    said("m1", "The device side of pairing is in src/client/channel.ts.", "p1"),
    ...read("r2", "Read src/wire/pairing.ts", "p1"),
    call("c4", "Deeper", { subagent: "p1", input: { prompt: "Check the ticket's fields." } }),
    started("n1", "Check the ticket's fields", { call: "c4", parent: "p1" }),
    ...read("r3", "Read src/wire/ticket.ts", "n1"),
    said("m2", "Push lives in src/web/push.ts.", "p2"),
    ended("p2", "Push lives in src/web/push.ts, the worker in src/web/worker.ts."),
    {
      type: "tool_call",
      agent: a,
      call: "w1",
      name: "Write",
      title: "Write tickets.md",
      input: {},
      subagent: "p3",
    } as EventBody,
    ...(asking
      ? [
          {
            type: "asked",
            agent: a,
            ask: "q1",
            call: "w1",
            title: "Write tickets.md",
            choices: [
              { id: "y", label: "Allow", kind: "allow" },
              { id: "n", label: "Reject", kind: "reject" },
            ],
            subagent: "p3",
          } as EventBody,
        ]
      : []),
  ]);
  state.now = NOW + 12_300;
  return state;
}

test("the overview on a wide terminal: the one asking first, then the running ones with a nested one under its parent, then the done one, and the selected one previewed beside the list", () => {
  const state = three(150, 34);
  expect(overviewRows(openView(state)).map((r) => [r.sub.id, r.depth, !!r.question])).toEqual([
    ["p3", 0, true],
    ["p1", 0, false],
    ["n1", 1, false],
    ["p2", 0, false],
  ]);
  k(state, "s", { alt: true });
  k(state, "down");
  expect(state.panel?.pick).toBe("p1");
  expect(shot(state).text).toMatchSnapshot();
});

test("on a narrow terminal the preview sits under the list, and it follows the selected one as it streams", () => {
  const state = three(80, 40);
  k(state, "s", { alt: true });
  k(state, "down");
  feed(state, "s1", [said("m3", "Pairing by code is in src/core/pairing.ts.", "p1")]);
  const text = shot(state).text;
  expect(text).toMatchSnapshot();
  expect(text).toContain("Pairing by code is in src/core/pairing.ts.");
});

test("from the prompt, down walks the pills to the subagents stop, down again opens the overview, up past the first row goes back to the prompt", () => {
  const state = three(150, 34, false);
  expect(barStops(state)).toEqual(["model", "subagents"]);
  k(state, "down");
  expect(state.barFocus).toBe("model");
  for (let i = 0; i < 10 && state.barFocus !== "subagents"; i++) k(state, "right");
  expect(state.barFocus).toBe("subagents");
  k(state, "down");
  expect(state.panel?.kind).toBe("subagents");
  k(state, "up");
  expect(state.panel).toBeUndefined();
  expect(state.barFocus).toBeUndefined();
  k(state, "down");
  for (let i = 0; i < 10 && state.barFocus !== "subagents"; i++) k(state, "right");
  k(state, "enter");
  expect(state.panel?.kind).toBe("subagents");
  k(state, "escape");
  expect(state.panel).toBeUndefined();
});

test("the asking one is answered from the overview, and enter reads a nested one in the side pane", () => {
  const state = three(150, 34);
  k(state, "s", { alt: true });
  expect(k(state, "y")).toEqual([{ kind: "answer", session: "s1", ask: "q1", choice: "y" }]);
  expect(state.editor.text).toBe("");
  k(state, "down");
  k(state, "down");
  expect(state.panel?.pick).toBe("n1");
  k(state, "enter");
  expect(state.panel).toBeUndefined();
  const view = openView(state)!;
  expect(view.side?.sub).toBe("n1");
  expect(view.expanded.size).toBe(0);
  expect(shot(state).text).toContain("Read src/wire/ticket.ts");
});

test("with no subagents there is no stop and the key says so", () => {
  const state = testState(150, 30);
  opened(state, session("s1", "/home/ada/Projects/wisp", "Plain", NOW));
  feed(state, "s1", [{ type: "prompt", agent: a, text: "hi" } as EventBody]);
  k(state, "s", { alt: true });
  expect(state.panel).toBeUndefined();
  expect(state.notice?.text).toBe("no subagents");
  k(state, "down");
  for (let i = 0; i < 10; i++) k(state, "right");
  expect(state.barFocus).not.toBe("subagents");
});
