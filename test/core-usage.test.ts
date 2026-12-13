import { expect, test } from "bun:test";
import type { query as sdkQuery } from "@anthropic-ai/claude-agent-sdk";
import { claudeUsage, usageWindows } from "../src/core/claude-usage.ts";

const METHOD = "usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET";
const window = (utilization: unknown, resets_at: unknown = "2026-12-13T15:00:00.000Z", extra = {}) => ({
  utilization,
  resets_at,
  ...extra,
});

test("the asked windows take the names a turn's rate limit event uses, and only valid ones", () => {
  expect(
    usageWindows({
      rate_limits_available: true,
      rate_limits: {
        five_hour: window(42, "2026-12-13T15:00:00.000Z", { utilization_precise: 41.73 }),
        seven_day: window(7.25, null),
        seven_day_opus: null,
        seven_day_sonnet: window(null),
        seven_day_oauth_apps: window(50),
        model_scoped: [{ display_name: "Fable", utilization: 10, resets_at: null }],
        extra_usage: { is_enabled: true, utilization: 3 },
      },
    }),
  ).toEqual([
    { name: "five_hour", usedPercent: 41.7, resetsAt: Date.parse("2026-12-13T15:00:00.000Z") },
    { name: "seven_day", usedPercent: 7.3 },
  ]);
  // A blocked account reads just under 100 in the precise figure: the reached state wins.
  expect(
    usageWindows({
      rate_limits_available: true,
      rate_limits: { five_hour: window(100, null, { utilization_precise: 99.6 }) },
    }),
  ).toEqual([{ name: "five_hour", usedPercent: 100 }]);
  for (const bad of [window(-1), window(101), window("42"), window(Number.NaN), "half", 7])
    expect(usageWindows({ rate_limits_available: true, rate_limits: { five_hour: bad } })).toEqual([]);
  expect(usageWindows({ rate_limits_available: true, rate_limits: { five_hour: window(5, "not a date") } })).toEqual([
    { name: "five_hour", usedPercent: 5 },
  ]);
  for (const nothing of [
    null,
    "x",
    {},
    { rate_limits_available: false, rate_limits: null },
    { rate_limits_available: true, rate_limits: null },
    { rate_limits_available: true, rate_limits: [] },
  ])
    expect(usageWindows(nothing)).toBeUndefined();
});

/** A Claude Code whose usage call does `answer`, recording how it was started and whether it was closed. */
function fakeClaude(answer: (() => Promise<unknown>) | undefined) {
  const seen = { closed: false, env: {} as Record<string, string | undefined>, asked: undefined as unknown };
  const fake = ((params: { options: { env: Record<string, string | undefined> } }) => {
    seen.env = params.options.env;
    return {
      close: () => {
        seen.closed = true;
      },
      ...(answer
        ? {
            [METHOD]: (opts: unknown) => {
              seen.asked = opts;
              return answer();
            },
          }
        : {}),
    };
  }) as unknown as typeof sdkQuery;
  return { fake, seen };
}

test("one ask: the profile's folder, no API key, skipBehaviors, and the process closed after", async () => {
  const { fake, seen } = fakeClaude(async () => ({
    rate_limits_available: true,
    rate_limits: { five_hour: window(12, null) },
  }));
  const before = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = "not-a-real-key";
  try {
    expect(await claudeUsage({ id: "work", dir: "/tmp/wisp-test-work" }, { keepApiKey: false, query: fake })).toEqual({
      windows: [{ name: "five_hour", usedPercent: 12 }],
    });
  } finally {
    if (before === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = before;
  }
  expect(seen.env.CLAUDE_CONFIG_DIR).toBe("/tmp/wisp-test-work");
  expect(seen.env.ANTHROPIC_API_KEY).toBeUndefined();
  expect(seen.asked).toEqual({ skipBehaviors: true });
  expect(seen.closed).toBe(true);
});

test("a timeout or an error rejects and still closes the process, a missing call or no plan limits is not an error", async () => {
  const hang = fakeClaude(() => new Promise(() => {}));
  const started = Date.now();
  const late = await claudeUsage({ id: "default" }, { keepApiKey: false, query: hang.fake, deadlineMs: 50 }).then(
    () => undefined,
    (e: Error) => e,
  );
  expect(late?.message).toContain("did not answer in time");
  expect(Date.now() - started).toBeLessThan(1000);
  expect(hang.seen.closed).toBe(true);
  const broken = fakeClaude(async () => Promise.reject(new Error("boom")));
  expect(
    await claudeUsage({ id: "default" }, { keepApiKey: false, query: broken.fake }).then(
      () => undefined,
      (e: Error) => e.message,
    ),
  ).toBe("boom");
  expect(broken.seen.closed).toBe(true);
  const old = fakeClaude(undefined);
  expect(await claudeUsage({ id: "default" }, { keepApiKey: false, query: old.fake })).toEqual({ unsupported: true });
  expect(old.seen.closed).toBe(true);
  const api = fakeClaude(async () => ({ rate_limits_available: false, rate_limits: null }));
  expect(await claudeUsage({ id: "default" }, { keepApiKey: false, query: api.fake })).toEqual({ nothing: true });
});

test("a weekly window that counts one model is kept under the model's name, once", () => {
  const row = (extra: object) => ({
    kind: "weekly_scoped",
    percent: 34,
    percent_precise: 33.7,
    resets_at: "2026-12-14T02:00:00+00:00",
    scope: { model: { id: null, display_name: "Fable" }, surface: null },
    ...extra,
  });
  const answer = (rows: unknown) => usageWindows({ rate_limits_available: true, rate_limits: { limits: rows } });
  expect(answer([{ kind: "session", percent: 37 }, row({})])).toEqual([
    { name: "seven_day_fable", usedPercent: 33.7, resetsAt: Date.parse("2026-12-14T02:00:00+00:00") },
  ]);
  expect(answer([row({ percent: 100, percent_precise: 99.5 })])).toEqual([
    { name: "seven_day_fable", usedPercent: 100, resetsAt: Date.parse("2026-12-14T02:00:00+00:00") },
  ]);
  expect(answer([row({ scope: null }), row({ percent: "x", percent_precise: null }), null, 4])).toEqual([]);
  expect(answer("rows")).toEqual([]);
  expect(
    usageWindows({
      rate_limits_available: true,
      rate_limits: {
        seven_day_opus: { utilization: 5, resets_at: null },
        limits: [row({ scope: { model: { display_name: "Opus" } } })],
      },
    }),
  ).toEqual([{ name: "seven_day_opus", usedPercent: 5 }]);
});
