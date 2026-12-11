import { expect, test } from "bun:test";
import type { Backend } from "../src/tui/backend.ts";
import { HOME, feed, opened, session, shot, testState } from "./support/tui.ts";
import { MODELS, MODES, fakeBackend, press, send, sessionState, typeText } from "./support/tui-pickers.ts";

const usage = { input: 3, output: 5, cacheRead: 0, cacheWrite: 0, costUsd: 0.001, durationMs: 900 };

test("the model pill shows the chosen model, by its name once the list is loaded", async () => {
  const state = sessionState();
  feed(state, "s1", [{ type: "agent_model", agent: "a1", model: "sonnet", resolved: "claude-sonnet-5-5" }]);
  expect(shot(state).line(23)).toContain(" sonnet ");
  const { backend } = fakeBackend(state);
  await send(state, backend, press("p", { alt: true }));
  await send(state, backend, press("escape"));
  expect(shot(state).line(23)).toContain(" Sonnet ");
});

test("the current model row is the one with the chosen id, and resolved only finds it when no id matches", async () => {
  const state = sessionState();
  feed(state, "s1", [{ type: "agent_model", agent: "a1", model: "default", resolved: "claude-sonnet-5-5" }]);
  const { backend } = fakeBackend(state);
  await send(state, backend, press("p", { alt: true }));
  expect(state.panel!.rows!.filter((r) => r.current).map((r) => r.id)).toEqual(["default"]);
  await send(state, backend, press("escape"));
  feed(state, "s1", [{ type: "agent_model", agent: "a1", model: "claude-haiku-5-5" }]);
  await send(state, backend, press("p", { alt: true }));
  expect(state.panel!.rows!.filter((r) => r.current).map((r) => r.id)).toEqual(["haiku"]);
  await send(state, backend, press("escape"));
  const fresh = testState(100, 24);
  opened(fresh, session("s2", `${HOME}/x`, "new", 1));
  fresh.views.get("s2")!.transcript.agents.a1!.model = undefined;
  const other = fakeBackend(fresh);
  await send(fresh, other.backend, press("p", { alt: true }));
  expect(fresh.panel!.rows!.some((r) => r.current)).toBe(false);
});

test("mode names come from the welcome: the pill and shift+tab work before any picker opened", async () => {
  const state = sessionState();
  state.modes = { claude: MODES.map((m) => ({ ...m, name: m.id === "acceptEdits" ? "Accept edits" : m.name })) };
  feed(state, "s1", [{ type: "agent_mode", agent: "a1", mode: "acceptEdits" }]);
  expect(shot(state).line(23)).toContain(" Accept edits ");
  let asked = 0;
  const { backend, calls } = fakeBackend(state);
  const counting: Backend = { ...backend, options: (id) => (asked++, backend.options(id)) };
  await send(state, counting, press("tab", { shift: true }));
  expect(calls).toEqual([{ mode: "plan" }]);
  expect(asked).toBe(0);
  expect(state.notice?.text).toBe("mode: plan");
});

test("older models sit under a dim heading the selection steps over, and the filter drops the heading", async () => {
  const state = sessionState();
  const { backend } = fakeBackend(state);
  await send(state, backend, press("p", { alt: true }));
  const s = shot(state);
  expect(s.text).toMatchSnapshot();
  expect(s.grid.roleOf("older")).toBe("textMute");
  for (let i = 0; i < 2; i++) await send(state, backend, press("down"));
  expect(state.panel!.selected).toBe(5);
  await send(state, backend, press("up"));
  expect(state.panel!.selected).toBe(3);
  await typeText(state, backend, "4");
  expect(state.panel!.rows!.length).toBe(6);
  expect(shot(state).text).not.toMatch(/│   older\n/);
});

test("the context meter marks where the backend compacts, below and past the mark", () => {
  const state = testState(100, 12, { layout: { sidebarShown: false, status: ["context"] } });
  opened(state, session("s1", `${HOME}/x`, "x", 1));
  const { glyphs } = state.settings;
  feed(state, "s1", [{ type: "agent_context", agent: "a1", usedTokens: 200_000, windowTokens: 1_000_000, compactAt: 800_000 }]);
  let line = shot(state).line(11);
  expect(line).toContain(`ctx ${glyphs.meterUsed.repeat(2)}${glyphs.meterLeft.repeat(6)}${glyphs.meterMark}${glyphs.meterLeft}`);
  expect(shot(state).grid.roleOf(glyphs.meterMark)).toBe("text");
  feed(state, "s1", [{ type: "agent_context", agent: "a1", usedTokens: 900_000, windowTokens: 1_000_000, compactAt: 800_000 }]);
  line = shot(state).line(11);
  expect(line).toContain(`ctx ${glyphs.meterUsed.repeat(8)}${glyphs.meterMark}${glyphs.meterLeft}`);
  feed(state, "s1", [{ type: "agent_context", agent: "a1", usedTokens: 900_000, windowTokens: 1_000_000 }]);
  expect(shot(state).line(11)).not.toContain(glyphs.meterMark);
});

test("a compaction is a quiet line where it happened, with its trigger and sizes", () => {
  const state = testState(80, 16, { layout: { sidebarShown: false } });
  opened(state, session("s1", `${HOME}/x`, "x", 1));
  feed(state, "s1", [
    { type: "prompt", agent: "a1", text: "build it" },
    { type: "message", agent: "a1", id: "m1", text: "Working on it." },
    { type: "compacted", agent: "a1", auto: true, tokensBefore: 412_000, tokensAfter: 38_000 },
    { type: "message", agent: "a1", id: "m2", text: "Done." },
    { type: "turn_ended", agent: "a1", reason: "completed", usage },
    { type: "prompt", agent: "a1", text: "/compact" },
    { type: "compacted", agent: "a1", auto: false, tokensBefore: 25_652 },
    { type: "turn_ended", agent: "a1", reason: "completed", usage: { ...usage, input: 0, output: 0, costUsd: 0 } },
  ]);
  const s = shot(state);
  expect(s.text).toMatchSnapshot();
  const rows = s.grid.rows().map((r) => r.trimEnd());
  const auto = rows.findIndex((r) => r.includes("compacted automatically"));
  expect(rows[auto]).toContain("412k to 38k");
  expect(auto).toBeGreaterThan(rows.findIndex((r) => r.includes("Working on it.")));
  expect(auto).toBeLessThan(rows.findIndex((r) => r.includes("Done.")));
  expect(rows.some((r) => r.includes("compacted on request") && r.includes("from 26k"))).toBe(true);
  expect(s.grid.roleOf("compacted")).toBe("textMute");
});

test("a turn the agent started itself reads as a quiet line, not as a person's prompt", () => {
  const state = testState(80, 12, { layout: { sidebarShown: false } });
  opened(state, session("s1", `${HOME}/x`, "x", 1));
  feed(state, "s1", [{ type: "message", agent: "a1", id: "x", text: "" }]);
  state.views.get("s1")!.transcript.apply({
    type: "event",
    session: "s1",
    event: { seq: 10, at: 0, by: { kind: "agent", agent: "a1" }, type: "prompt", agent: "a1", text: "Background task completed: count" },
  });
  state.views.get("s1")!.lastSeq = 10;
  feed(state, "s1", [{ type: "message", agent: "a1", id: "m1", text: "It counted 3." }]);
  const s = shot(state);
  expect(s.line(0)).toBe(" Background task completed: count");
  expect(s.grid.roleOf("Background task")).toBe("textMute");
  expect(s.text).not.toContain(" a1 ");
  expect(s.text).toContain("It counted 3.");
});

test("a late subagent message redraws the older turn that holds its call", () => {
  const state = testState(80, 20, { layout: { sidebarShown: false } });
  opened(state, session("s1", `${HOME}/x`, "x", 1));
  feed(state, "s1", [
    { type: "prompt", agent: "a1", text: "count in the background" },
    { type: "tool_call", agent: "a1", call: "b1", name: "Agent", title: "Agent: count", input: {} },
    { type: "tool_result", agent: "a1", call: "b1", ok: true, text: "Async agent launched successfully." },
    { type: "turn_ended", agent: "a1", reason: "completed", usage },
    { type: "prompt", agent: "a1", text: "meanwhile" },
    { type: "message", agent: "a1", id: "m2", text: "Sure." },
    { type: "turn_ended", agent: "a1", reason: "completed", usage },
  ]);
  const before = shot(state).text;
  expect(before).not.toContain("counted to three");
  feed(state, "s1", [{ type: "message", agent: "a1", id: "s1", text: "counted to three", parent: "b1" }]);
  const rows = shot(state).grid.rows().map((r) => r.trimEnd());
  const late = rows.findIndex((r) => r.includes("counted to three"));
  expect(late).toBeGreaterThan(rows.findIndex((r) => r.includes("Agent: count")));
  expect(late).toBeLessThan(rows.findIndex((r) => r.includes("meanwhile")));
});
