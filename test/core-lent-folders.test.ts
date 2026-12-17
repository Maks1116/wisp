import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { remoteLayer } from "../src/core/remote.ts";
import type { RequestBody } from "../src/protocol.ts";
import { type FakeCore, startFake, tempDir, type Watched } from "./support/harness.ts";
import { type Device, device } from "./support/remote.ts";

let dir: ReturnType<typeof tempDir>;
let fake: FakeCore | undefined;
const open: Device[] = [];

afterEach(async () => {
  for (const d of open.splice(0)) d.close();
  await fake?.core.stop();
  fake = undefined;
  dir[Symbol.dispose]();
});

const ask = (c: Watched | Device, body: RequestBody) => c.request(body) as Promise<any>;
const why = (p: Promise<unknown>) =>
  p.then(
    () => "no error",
    (e: { code?: string; message?: string }) => `${e.code}: ${e.message}`,
  );

test("a new session starts in any folder the computer lends, and none outside them", async () => {
  dir = tempDir();
  fake = await startFake(join(dir.path, "core"), { remote: { listen: "127.0.0.1:0" }, remoteLayer: remoteLayer() });
  const owner = await fake.client();
  const { ticket } = await ask(owner, { type: "create_ticket", worker: true });
  const box = await device({ ticket, name: "box" });
  open.push(box);
  await box.next((m) => m.type === "welcome");
  await ask(box, { type: "offer_worker", name: "box", os: "linux", root: "/srv/app", folders: ["/srv/docs"] });
  const made = await ask(box, { type: "create_session", cwd: "/srv/docs/guide", worker: "box" });
  expect(made.session.cwd).toBe("/srv/docs/guide");
  expect(await why(ask(box, { type: "create_session", cwd: "/srv/other", worker: "box" }))).toStartWith(
    "bad_request: cwd must be an absolute path inside a folder the worker lends",
  );
  await ask(box, { type: "worker_folders", folders: [] });
  expect(await why(ask(box, { type: "prompt", session: made.session.id, text: "hi" }))).toStartWith(
    "bad_request: folder not shared",
  );
});
