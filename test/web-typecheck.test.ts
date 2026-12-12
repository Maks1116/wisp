import { expect, test } from "bun:test";

// The web client compiles src/wire under the DOM's types, which are stricter than Bun's in places
// (`WebSocket.send` takes only ArrayBuffer-backed arrays). The root typecheck does not see that.
test("src/web and the src/wire files it imports type check under the DOM's types", () => {
  const run = Bun.spawnSync(["bun", "x", "tsc", "--noEmit", "-p", "src/web"], { cwd: `${import.meta.dir}/..`, stdout: "pipe", stderr: "pipe" });
  expect(run.stdout.toString() + run.stderr.toString()).toBe("");
  expect(run.exitCode).toBe(0);
}, 60_000);
