import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { type FakeCore, startFake, tempDir } from "./support/harness.ts";

let dir: ReturnType<typeof tempDir>;
let fake: FakeCore | undefined;

afterEach(async () => {
  await fake?.core.stop();
  fake = undefined;
  dir[Symbol.dispose]();
});

test("an attach cut short by a later one, or by a detach, is answered cancelled, and the later one completes", async () => {
  dir = tempDir();
  fake = await startFake(join(dir.path, "core"), {});
  const owner = await fake.client();
  const { session } = await owner.request({ type: "create_session", cwd: dir.path });
  await owner.request({ type: "attach", session: session.id, from: 0 });
  const ended = () => owner.events().filter((e) => e.type === "turn_ended").length;
  for (let i = 0; i < 3; i++) {
    await owner.request({ type: "prompt", session: session.id, text: `hello ${"x".repeat(1_500_000)}` });
    while (ended() <= i) await Bun.sleep(5);
  }
  const reader = await fake.client();
  // Both requests are read in one go, so the first replay is still running when the second comes.
  const first = reader.request({ type: "attach", session: session.id, from: 0 }).then(
    () => "done",
    (e: { code?: string }) => e.code,
  );
  const second = reader.request({ type: "attach", session: session.id, from: 0 });
  expect(await first).toBe("cancelled");
  await second;
  const third = reader.request({ type: "attach", session: session.id, from: 0 }).then(
    () => "done",
    (e: { code?: string }) => e.code,
  );
  await reader.request({ type: "detach", session: session.id });
  expect(await third).toBe("cancelled");
});
