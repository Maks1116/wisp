import { expect, test } from "bun:test";
import { profileLabel } from "../src/client/accounts.ts";
import { ownProfiles } from "../src/core/reach.ts";
import type { Event } from "../src/protocol.ts";
import { applyUpdate, initialState, viewOf } from "../src/web/state.ts";

test("a guest's page follows its session to another account, by label, with no folder or email", () => {
  const state = initialState("https://wisp.example");
  state.core = "paws";
  state.profiles = ownProfiles([
    { id: "default", available: true, dir: "/home/bob/.claude", account: { email: "bob@example.org" } },
    { id: "work", label: "Work", available: true, dir: "/home/bob/.claude-work" },
  ]);
  const by = { kind: "core" } as const;
  const events: Event[] = [
    { seq: 1, at: 1, by, type: "session_created", cwd: "/srv/ann", title: "" },
    { seq: 2, at: 2, by, type: "agent_added", agent: "a1", backend: "claude" },
    { seq: 3, at: 3, by, type: "agent_profile", agent: "a1", profile: "default" },
  ] as Event[];
  for (const event of events) applyUpdate(state, { type: "event", session: "s1", event });
  const agent = () => Object.values(viewOf(state, "s1").transcript.agents)[0]!;
  expect(profileLabel(state.profiles, agent().profile ?? "default")).toBe("acc 1");
  const moved = {
    seq: 4,
    at: 4,
    by,
    type: "agent_profile",
    agent: "a1",
    profile: "work",
    reason: "default reached its limit",
  };
  applyUpdate(state, { type: "event", session: "s1", event: moved as Event });
  expect(profileLabel(state.profiles, agent().profile ?? "default")).toBe("Work");
  expect(JSON.stringify(state.profiles)).not.toContain("example.org");
  expect(JSON.stringify(state.profiles)).not.toContain(".claude");
});
