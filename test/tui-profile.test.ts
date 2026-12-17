import { expect, test } from "bun:test";
import { CoreError } from "../src/client/connection.ts";
import type { EventBody, Profile } from "../src/protocol.ts";
import type { Backend } from "../src/tui/backend.ts";
import { summary } from "../src/tui/summaries.ts";
import { LIMITS } from "./support/fake.ts";
import { feed, shot } from "./support/tui.ts";
import { fakeBackend, press, send, sessionState, typeText } from "./support/tui-pickers.ts";

const PROFILES: Profile[] = [
  {
    id: "default",
    available: true,
    account: { email: "ann@example.com", organization: "Ann's Organization", plan: "max" },
  },
  {
    id: "work",
    dir: "~/.claude-work",
    available: true,
    account: { email: "ann@corp.example", organization: "Corp Example", plan: "team" },
  },
  {
    id: "spare",
    dir: "~/.claude-spare",
    available: false,
    reason: "not signed in: run CLAUDE_CONFIG_DIR=~/.claude-spare claude",
  },
];
const usage = { input: 3, output: 5, cacheRead: 0, cacheWrite: 0, costUsd: 0.001, durationMs: 900 };

function profiled(width = 100) {
  const state = sessionState(width, 24);
  state.profiles = PROFILES;
  const { backend, calls, refuse } = fakeBackend(state);
  const withProfiles: Backend = {
    options: async (id) => ({ ...(await backend.options(id)), profiles: PROFILES }),
    refreshProfile: backend.refreshProfile,
    configure: async (id, change) => {
      await backend.configure(id, change);
      if (change.profile) feed(state, id, [{ type: "agent_profile", agent: "a1", profile: change.profile }]);
    },
  };
  return { state, backend: withProfiles, calls, refuse };
}

test("the profile pill sits beside the model only when there is more than one profile", () => {
  const { state } = profiled();
  state.sidebar = false;
  expect(shot(state).line(23)).toMatch(/ sonnet +Ann +~\/x/);
  expect(shot(state).grid.roleOf("Ann ")).toBe("onAccent/accent2");
  state.profiles = [PROFILES[0]!];
  expect(shot(state).line(23)).not.toContain("Ann");
});

test("the profile picker lists profiles, an unavailable one dimmed with its reason, and enter on it only says why", async () => {
  const { state, backend, calls } = profiled(130);
  await send(state, backend, press("a", { alt: true }));
  expect(state.panel?.kind).toBe("profile");
  const s = shot(state);
  expect(s.text).toMatchSnapshot();
  expect(s.grid.roleOf("acc 3")).toBe("textMute");
  expect(s.text).not.toContain("@");
  expect(s.text).toContain("not signed in: run CLAUDE_CONFIG_DIR=~/.claude-spare claude");
  await send(state, backend, press("down"));
  await send(state, backend, press("down"));
  await send(state, backend, press("enter"));
  expect(calls).toEqual([]);
  expect(state.notice).toMatchObject({ text: "acc 3 is not available", detail: PROFILES[2]!.reason });
  expect(state.panel?.kind).toBe("profile");
  await send(state, backend, press("escape"));
  await typeText(state, backend, "/profile");
  await send(state, backend, press("enter"));
  expect(state.panel?.kind).toBe("profile");
  await send(state, backend, press("down"));
  await send(state, backend, press("enter"));
  expect(calls).toEqual([{ profile: "work" }]);
  expect(state.notice?.text).toBe("profile: acc 2");
  expect(shot(state).text).toContain(" acc 2  team");
});

test("a profile change during a turn waits, like the model", async () => {
  const { state, backend, refuse } = profiled();
  refuse(new CoreError("turn_running", "a1 is still working"));
  await send(state, backend, press("a", { alt: true }));
  await send(state, backend, press("down"));
  await send(state, backend, press("enter"));
  expect(state.notice).toMatchObject({ text: "the profile changes after this turn", role: "warn" });
});

test("the limit meters follow the open agent's profile, in the bar and in the sidebar", () => {
  const { state } = profiled(140);
  state.limits = { claude: LIMITS };
  state.profileLimits = { default: LIMITS, work: [{ name: "five_hour", usedPercent: 90 }] };
  expect(shot(state).text).toMatch(/5h ━+ 72%/);
  expect(shot(state).line(23)).not.toContain("5h");
  feed(state, "s1", [{ type: "agent_profile", agent: "a1", profile: "work" }]);
  expect(shot(state).text).toMatch(/5h ━+ 10%/);
  expect(shot(state).text).not.toContain("7d");
  state.sidebar = false;
  expect(shot(state).line(23)).toContain("5h ━━━━━━━━━━ 10%");
});

test("a switch the core made, and a fresh start, are quiet lines where they happened, the fresh one in warn", () => {
  const { state } = profiled();
  feed(state, "s1", [
    { type: "prompt", agent: "a1", text: "go on" },
    { type: "agent_profile", agent: "a1", profile: "work", reason: "default reached its limit" },
    { type: "agent_fresh", agent: "a1", reason: "could not copy it to work" },
    { type: "message", agent: "a1", id: "m2", text: "Starting over." },
    { type: "turn_ended", agent: "a1", reason: "completed", usage },
    { type: "agent_profile", agent: "a1", profile: "default" },
  ] as EventBody[]);
  const s = shot(state);
  expect(s.text).toMatchSnapshot();
  const rows = s.grid.rows();
  const moved = rows.findIndex((r) => r.includes("profile acc 2   default reached its limit"));
  const fresh = rows.findIndex((r) => r.includes("context not carried over   could not copy it to work"));
  expect(moved).toBeGreaterThan(rows.findIndex((r) => r.includes("go on")));
  expect(fresh).toBeGreaterThan(moved);
  expect(fresh).toBeLessThan(rows.findIndex((r) => r.includes("Starting over.")));
  expect(s.grid.roleOf("context not carried over")).toBe("warn");
  expect(s.grid.roleOf("profile acc 2")).toBe("textMute");
  expect(rows.filter((r) => r.includes("profile default")).length).toBe(0);
});

test("the context meter moves when only agent_context arrives during a turn", () => {
  const { state } = profiled(140);
  feed(state, "s1", [
    { type: "prompt", agent: "a1", text: "go on" },
    { type: "agent_context", agent: "a1", usedTokens: 100_000, windowTokens: 1_000_000 },
  ] as EventBody[]);
  const before = shot(state).line(23);
  expect(before).toContain("100k/1M");
  feed(state, "s1", [{ type: "agent_context", agent: "a1", usedTokens: 500_000, windowTokens: 1_000_000 }]);
  expect(shot(state).line(23)).toContain("500k/1M");
  expect(shot(state).line(23)).toContain("working");
});

test("a collapsed Edit or Write counts from the change once the result has one, from the strings before", () => {
  const { glyphs } = sessionState().settings;
  const input = { file_path: "a.ts", old_string: "a", new_string: "b\nc" };
  expect(summary("Edit", input, "ok", glyphs)).toBe(`${glyphs.plus}2 ${glyphs.minus}1`);
  expect(summary("Edit", input, "ok", glyphs, [], { path: "a.ts", added: 7, removed: 3 })).toBe(
    `${glyphs.plus}7 ${glyphs.minus}3`,
  );
  expect(
    summary("Write", { file_path: "n.ts", content: "x" }, "ok", glyphs, [], { path: "n.ts", added: 12, removed: 0 }),
  ).toBe(`${glyphs.plus}12 ${glyphs.minus}0`);
});

test("a running Edit row counts its strings, and the core's change replaces them when it is done", () => {
  const { state } = profiled();
  feed(state, "s1", [
    { type: "prompt", agent: "a1", text: "edit it" },
    {
      type: "tool_call",
      agent: "a1",
      call: "c1",
      name: "Edit",
      title: "Edit a.ts",
      input: { file_path: "a.ts", old_string: "a", new_string: "b\nc" },
    },
  ] as EventBody[]);
  expect(shot(state).text).toContain("Edit a.ts   +2 −1");
  feed(state, "s1", [
    {
      type: "tool_result",
      agent: "a1",
      call: "c1",
      ok: true,
      text: "ok",
      change: { path: "a.ts", added: 5, removed: 4 },
    },
  ] as EventBody[]);
  expect(shot(state).text).toContain("Edit a.ts   +5 −4");
});

test("a click on the profile pill opens its picker", async () => {
  const { state, backend } = profiled();
  state.sidebar = false;
  const at = shot(state).line(23).indexOf(" Ann ");
  await send(state, backend, { type: "mouse", button: "left", release: false, x: at + 2, y: 23 });
  expect(state.panel?.kind).toBe("profile");
});

test("the profile picker refreshes from the options reply", async () => {
  const { state, backend } = profiled();
  state.profiles = [PROFILES[0]!];
  await send(state, backend, press("a", { alt: true }));
  expect(state.panel?.rows?.map((r) => r.id)).toEqual(["default", "work", "spare"]);
  expect(state.profiles).toEqual(PROFILES);
});
