import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type FakeCore, isEvent, startFake, tempDir, type Watched } from "./support/harness.ts";

let dir: ReturnType<typeof tempDir>;
let fake: FakeCore | undefined;

afterEach(async () => {
  await fake?.core.stop();
  fake = undefined;
  dir[Symbol.dispose]();
});

async function setup() {
  fake = await startFake(dir.path);
  return fake.client();
}

async function until(check: () => boolean) {
  for (let i = 0; i < 200 && !check(); i++) await Bun.sleep(5);
  expect(check()).toBe(true);
}

const ids = async (c: Watched, archived?: boolean) =>
  (await c.request({ type: "list_sessions", archived })).sessions.map((s) => s.id);

test("an archived session leaves the default list, is listed on request with its flag, and comes back", async () => {
  dir = tempDir();
  const a = await setup();
  const b = await fake!.client();
  const { session: one } = await a.request({ type: "create_session", cwd: dir.path });
  const { session: two } = await a.request({ type: "create_session", cwd: dir.path });
  await a.request({ type: "archive_session", session: one.id, archived: true });
  await until(() =>
    b.statuses.some((s) => s.type === "session" && s.session.id === one.id && s.session.archived === true),
  );
  expect(await ids(a)).toEqual([two.id]);
  expect((await ids(a, true)).sort()).toEqual([one.id, two.id].sort());
  a.close();
  await fake!.core.stop();
  const c = await setup();
  expect(await ids(c)).toEqual([two.id]);
  await c.request({ type: "archive_session", session: one.id, archived: false });
  expect((await ids(c)).sort()).toEqual([one.id, two.id].sort());
  await c.request({ type: "attach", session: one.id, from: 0 });
  await c.waitFor(isEvent("session_archived", (e) => !e.archived));
  expect(
    c
      .events()
      .filter((e) => e.type === "session_archived")
      .map((e) => e.type === "session_archived" && e.archived),
  ).toEqual([true, false]);
});

test("delete removes the log, the sidecar and stored images, tells every client, and is refused during a turn", async () => {
  dir = tempDir();
  const a = await setup();
  const b = await fake!.client();
  const { session } = await a.request({ type: "create_session", cwd: dir.path });
  await a.request({ type: "attach", session: session.id, from: 0 });
  const { seq } = await a.request({ type: "prompt", session: session.id, text: "hang" });
  await a.waitFor((u) => u.type === "delta");
  await expect(a.request({ type: "delete_session", session: session.id })).rejects.toMatchObject({
    code: "turn_running",
  });
  await a.request({ type: "cancel", session: session.id });
  await a.waitFor(isEvent("agent_state", (e) => e.seq > seq && e.state === "ready"));
  const files = [`sessions/${session.id}.jsonl`, `sessions/${session.id}.json`, `blobs/${session.id}`];
  mkdirSync(join(fake!.data, "blobs", session.id), { recursive: true });
  writeFileSync(join(fake!.data, "blobs", session.id, "x.png"), "x");
  expect(files.map((f) => existsSync(join(fake!.data, f)))).toEqual([true, true, true]);
  await a.request({ type: "delete_session", session: session.id });
  expect(files.map((f) => existsSync(join(fake!.data, f)))).toEqual([false, false, false]);
  await until(() => b.statuses.some((s) => s.type === "session_deleted" && s.session === session.id));
  expect(await ids(a, true)).toEqual([]);
  await expect(a.request({ type: "prompt", session: session.id, text: "hello" })).rejects.toMatchObject({
    code: "unknown_session",
  });
});
