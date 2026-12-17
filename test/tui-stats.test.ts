import { expect, test } from "bun:test";
import type { Connection } from "../src/client/connection.ts";
import { count, length, type Stats, statsText } from "../src/client/stats.ts";
import { WISP_COMMANDS } from "../src/tui/slash.ts";
import type { Effect } from "../src/tui/state.ts";
import { openStats, statsRequest } from "../src/tui/stats.ts";
import { shot, testState } from "./support/tui.ts";

const STATS: Stats = {
  people: [
    {
      who: "you",
      you: true,
      turns: 40,
      tokens: 1_234_000,
      costUsd: 4.2,
      peakDay: 310_000,
      longestTurnMs: (3 * 60 + 12) * 60_000,
      streak: 4,
      longestStreak: 9,
    },
    {
      who: "guest 1",
      turns: 3,
      tokens: 870,
      costUsd: 0.1,
      peakDay: 870,
      longestTurnMs: 45_000,
      streak: 0,
      longestStreak: 1,
    },
  ],
  accounts: [
    {
      profile: "work",
      windows: [
        {
          name: "five_hour",
          since: 0,
          usedPercent: 62,
          people: [
            { who: "you", you: true, tokens: 340_000, costUsd: 1.2, share: 41.3 },
            { who: "guest 1", tokens: 870, costUsd: 0.6, share: 20.7, budget: 5 },
          ],
        },
        { name: "seven_day", since: 0, people: [] },
      ],
    },
  ],
};

test("numbers are compact", () => {
  expect([count(87), count(1234), count(340_000), count(1_234_000), count(2_500_000_000)]).toEqual([
    "87",
    "1.2k",
    "340k",
    "1.2M",
    "2.5B",
  ]);
  expect([length(45_000), length(12 * 60_000), length(3 * 3_600_000), length(192 * 60_000)]).toEqual([
    "45s",
    "12m",
    "3h",
    "3h 12m",
  ]);
});

test("/stats asks the core and lists people, then each window with its estimated shares", async () => {
  expect(WISP_COMMANDS.some((c) => c.name === "/stats")).toBe(true);
  const state = testState(110, 24);
  state.profiles = [{ id: "work", label: "work", available: true }];
  const effects: Effect[] = [];
  openStats(state, effects);
  expect(effects).toEqual([{ kind: "stats" }]);
  expect(shot(state).text).toContain("loading");
  const c = { request: async () => ({ type: "stats", ...STATS }) } as unknown as Connection;
  await statsRequest(state, c, () => {});
  const text = shot(state).text;
  expect(text).toContain("1.2M tokens   peak 310k/day   longest 3h 12m   streak 4d   best 9d");
  expect(text).toContain("work   5 hours   62% used");
  expect(text).toContain("$1.20   340k tokens   ~41%");
  expect(text).not.toContain("7 days");
});

test("wisp stats prints the same words", () => {
  const text = statsText(STATS, (id) => id);
  expect(text).toBe(
    [
      "you       1.2M tokens   peak 310k/day   longest 3h 12m   streak 4d   best 9d",
      "guest 1   870 tokens   peak 870/day   longest 45s   streak 0d   best 1d",
      "",
      "work   5 hours   62% used",
      "  you       $1.20   340k tokens   ~41%",
      "  guest 1   $0.60 of $5   870 tokens   ~21%",
      "",
    ].join("\n"),
  );
  expect(statsText({ people: [], accounts: [] }, (id) => id)).toBe("no turns yet\n");
});
