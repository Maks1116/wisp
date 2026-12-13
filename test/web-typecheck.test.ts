import { expect, test } from "bun:test";

// The DOM's types are stricter than Bun's (`WebSocket.send` takes only ArrayBuffer-backed arrays).
test("src/web and the src/wire files it imports type check under the DOM's types", () => {
  const run = Bun.spawnSync(["bun", "x", "tsc", "--noEmit", "-p", "src/web"], {
    cwd: `${import.meta.dir}/..`,
    stdout: "pipe",
    stderr: "pipe",
  });
  expect(run.stdout.toString() + run.stderr.toString()).toBe("");
  expect(run.exitCode).toBe(0);
}, 60_000);
