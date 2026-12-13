import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { limitsStore } from "../src/core/limits-store.ts";
import { tempDir } from "./support/harness.ts";

test("the latest limits are kept across a restart, without windows whose reset has passed", () => {
  using dir = tempDir();
  const first = limitsStore(dir.path, () => 1000);
  const windows = [
    { name: "five_hour", usedPercent: 40, resetsAt: 5000 },
    { name: "seven_day", usedPercent: 12, resetsAt: 90000 },
  ];
  expect(first.set("claude", "default", windows)).toBe(true);
  expect(first.set("claude", "default", windows)).toBe(false);
  expect(first.set("claude", "work", [{ name: "five_hour", usedPercent: 3, resetsAt: 2000 }])).toBe(true);

  expect(limitsStore(dir.path, () => 1500).all()).toEqual([
    { backend: "claude", profile: "default", windows, at: 1000 },
    { backend: "claude", profile: "work", windows: [{ name: "five_hour", usedPercent: 3, resetsAt: 2000 }], at: 1000 },
  ]);
  // Past 5000 the five hour window of "default" is gone, and "work" has nothing left to say.
  expect(limitsStore(dir.path, () => 6000).all()).toEqual([
    { backend: "claude", profile: "default", windows: [windows[1]!], at: 1000 },
  ]);
});

test("the same list learned a minute later is kept and sent again with its new time, sooner it is not", () => {
  using dir = tempDir();
  let now = 1000;
  const store = limitsStore(dir.path, () => now);
  const windows = [{ name: "five_hour", usedPercent: 40 }];
  expect(store.set("claude", "default", windows)).toBe(true);
  now = 50_000;
  expect(store.set("claude", "default", windows)).toBe(false);
  expect(store.set("claude", "default", windows, 61_000)).toBe(true);
  expect(limitsStore(dir.path).get("claude", "default")).toEqual({
    backend: "claude",
    profile: "default",
    windows,
    at: 61_000,
  });
  writeFileSync(
    join(dir.path, "limits.json"),
    JSON.stringify([{ backend: "claude", profile: "old", windows, at: "yesterday" }]),
  );
  expect(limitsStore(dir.path).all()).toEqual([{ backend: "claude", profile: "old", windows }]);
});

test("a limits file that cannot be read counts as empty and is replaced by the next list", () => {
  using dir = tempDir();
  writeFileSync(join(dir.path, "limits.json"), "{ not json");
  const store = limitsStore(dir.path);
  expect(store.all()).toEqual([]);
  expect(store.set("claude", "default", [{ name: "five_hour", usedPercent: 1 }])).toBe(true);
  expect(limitsStore(dir.path).all()).toHaveLength(1);
});

test("a turn's report keeps a window it does not name, until that window resets", async () => {
  const { coreLimits } = await import("../src/core/limits.ts");
  using dir = tempDir();
  let now = 1_000_000;
  const sent: unknown[] = [];
  const limits = coreLimits({
    data: dir.path,
    note: () => {},
    broadcast: (m) => sent.push(m),
    profiles: () => [{ id: "default" }],
    needsLogin: () => false,
    everyMinutes: () => 0,
    clock: { now: () => now, later: () => ({ cancel() {} }) },
  });
  limits.reported("claude", "default", [
    { name: "five_hour", usedPercent: 10 },
    { name: "seven_day_fable", usedPercent: 34, resetsAt: now + 5000 },
  ]);
  limits.reported("claude", "default", [{ name: "five_hour", usedPercent: 12 }]);
  expect(limits.all()[0]!.windows).toEqual([
    { name: "five_hour", usedPercent: 12 },
    { name: "seven_day_fable", usedPercent: 34, resetsAt: 1_005_000 },
  ]);
  now += 6000;
  limits.reported("claude", "default", [{ name: "five_hour", usedPercent: 13 }]);
  expect(limits.all()[0]!.windows).toEqual([{ name: "five_hour", usedPercent: 13 }]);
  limits.stop();
});
