import { expect, test } from "bun:test";
import { connect } from "../src/client/connection.ts";
import { Transcript } from "../src/client/transcript.ts";
import type { EventBody, Profile } from "../src/protocol.ts";
import { handle } from "../src/tui/input.ts";
import { decode } from "../src/tui/keys.ts";
import { startLink } from "../src/tui/link.ts";
import { resolve } from "../src/tui/settings.ts";
import { infoArrived } from "../src/tui/settings-screen.ts";
import { applySettings, initialState } from "../src/tui/state.ts";
import { frame } from "../src/tui/views/frame.ts";
import { startFake, tempDir } from "./support/harness.ts";
import { feed, shot, testSettings } from "./support/tui.ts";
import { fakeBackend, press, send, sessionState } from "./support/tui-pickers.ts";
import { INFO } from "./support/tui-settings.ts";

const PROFILES: Profile[] = [
  {
    id: "default",
    available: true,
    account: { email: "ann@example.com", organization: "Ann's Organization", plan: "max" },
  },
  { id: "work", dir: "/home/ada/.claude-work", label: "office", available: true },
];
const usage = { input: 3, output: 5, cacheRead: 0, cacheWrite: 0, costUsd: 0.001, durationMs: 900 };
const turn = (text: string, profile?: string): EventBody[] => [
  { type: "prompt", agent: "a1", text },
  { type: "message", agent: "a1", id: `m-${text}`, text: "Done." },
  { type: "turn_ended", agent: "a1", reason: "completed", usage, ...(profile ? { profile } : {}) },
];

function labelled(layout: Record<string, unknown> = {}) {
  const state = sessionState(100, 30);
  applySettings(state, testSettings({ layout }));
  state.profiles = PROFILES;
  return state;
}

test("the transcript keeps the profile that finished each turn, and none from an old log", () => {
  const t = new Transcript();
  const bodies: EventBody[] = [
    { type: "agent_added", agent: "a1", backend: "claude" },
    ...turn("one", "work"),
    ...turn("two"),
  ];
  bodies.forEach((body, seq) => {
    t.apply({ type: "event", session: "s1", event: { seq, at: 0, by: { kind: "user", name: "ada" }, ...body } });
  });
  expect(t.turns.map((x) => x.profile)).toEqual(["work", undefined]);
});

test("each response ends with its account's label, dim, after its time and cost", () => {
  const state = labelled();
  feed(state, "s1", [
    ...turn("first", "work"),
    ...turn("second", "default"),
    ...turn("old"),
    ...turn("gone", "travel"),
  ]);
  const s = shot(state);
  expect(s.text).toMatchSnapshot();
  expect(s.text).toContain("0.9s   3 in  5 out   $0.0010   office");
  expect(s.text).toContain("0.9s   3 in  5 out   $0.0010   Ann");
  expect(s.text).toContain("0.9s   3 in  5 out   $0.0010   travel");
  expect(s.grid.roleOf("office")).toBe("textMute");
  expect(s.text).not.toContain("@");
  const ends = s.grid.rows().filter((r) => r.includes("3 in  5 out"));
  expect(ends.filter((r) => r.trimEnd().endsWith("$0.0010"))).toHaveLength(2);
});

test("a running turn shows the agent's profile now, and follows a switch", () => {
  const state = labelled();
  feed(state, "s1", [{ type: "prompt", agent: "a1", text: "go on" }]);
  expect(shot(state).text).toMatch(/working {3}Ann/);
  feed(state, "s1", [{ type: "agent_profile", agent: "a1", profile: "work", reason: "Ann reached its limit" }]);
  expect(shot(state).text).toMatch(/working {3}office/);
});

test("auto labels only with more than one profile, always and never do what they say", () => {
  const state = labelled();
  feed(state, "s1", turn("first", "work"));
  state.profiles = [PROFILES[0]!];
  expect(shot(state).text).not.toContain("$0.0010   ");
  applySettings(state, testSettings({ layout: { accountLabel: "always" } }));
  expect(shot(state).text).toContain("$0.0010   work");
  state.profiles = PROFILES;
  applySettings(state, testSettings({ layout: { accountLabel: "never" } }));
  expect(shot(state).text).not.toContain("office");
});

test("the settings screen steps accountLabel through auto, always and never", async () => {
  const state = sessionState(110, 60);
  const { backend } = fakeBackend(state);
  await send(state, backend, press(",", { alt: true }));
  infoArrived(state, structuredClone(INFO));
  state.settingsView!.selected = "layout.accountLabel";
  expect(shot(state).text).toContain("accountLabel      auto");
  expect(await send(state, backend, press("enter"))).toEqual([
    { kind: "writeConfig", edits: [{ table: "layout", key: "accountLabel", value: "always" }] },
  ]);
});

test("a real core's turn carries its profile into the label", async () => {
  using dir = tempDir();
  const fake = await startFake(dir.path);
  const state = initialState(
    resolve({ layout: { accountLabel: "always" } }).settings,
    { width: 100, height: 30 },
    dir.path,
    "/nowhere",
  );
  const link = startLink(state, { connect: () => connect(fake.socket, "test ui"), changed: () => {} });
  try {
    for (let waited = 0; waited < 3000 && state.connection.state !== "connected"; waited += 10) await Bun.sleep(10);
    for (const input of decode("hello\r", true).inputs)
      for (const effect of handle(state, input)) await link.run(effect);
    let text = "";
    for (let waited = 0; waited < 3000 && !text.includes("$0.0010"); waited += 10) {
      await Bun.sleep(10);
      text = frame(state).grid.text();
    }
    expect(text).toContain("$0.0010   acc 1");
  } finally {
    await link.stop();
    await fake.core.stop();
  }
});
