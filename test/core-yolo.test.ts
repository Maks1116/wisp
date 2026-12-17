import { afterEach, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { CoreOptions } from "../src/core/core-options.ts";
import { remoteLayer } from "../src/core/remote.ts";
import type { RequestBody } from "../src/protocol.ts";
import { type FakeCore, startFake, tempDir, type Watched } from "./support/harness.ts";
import { type Device, device } from "./support/remote.ts";

// yolo: on the core's machine only with [core] yolo, on another computer only from that computer (kb/yolo.md).

let dir: ReturnType<typeof tempDir>;
let fake: FakeCore | undefined;
const open: Device[] = [];

afterEach(async () => {
  for (const d of open.splice(0)) d.close();
  await fake?.core.stop();
  fake = undefined;
  dir[Symbol.dispose]();
});

const YOLO = "bypassPermissions";
const ask = (c: Watched | Device, body: RequestBody) => c.request(body) as Promise<any>;
const refusal = (p: Promise<unknown>) =>
  p.then(
    () => "no error",
    (e: { code?: string; message?: string }) => `${e.code}: ${e.message}`,
  );
const yolo = (c: Watched | Device, session: string) => ask(c, { type: "configure_agent", session, mode: YOLO });
const modeOf = async (c: Watched | Device, session: string) =>
  (await ask(c, { type: "list_sessions" })).sessions.find((s: { id: string }) => s.id === session).agents[0].mode;

async function paired(owner: Watched, name: string, body: Partial<Extract<RequestBody, { type: "create_ticket" }>>) {
  const { ticket } = await ask(owner, { type: "create_ticket", ...body });
  const d = await device({ ticket, name });
  open.push(d);
  await d.next((m) => m.type === "welcome");
  return d;
}

async function start(allowBypass: boolean, keep = false) {
  if (!keep) dir = tempDir();
  const extra: Partial<CoreOptions> = {
    remote: { listen: "127.0.0.1:0" },
    remoteLayer: remoteLayer(),
    flags: { allowBypass, keepApiKey: false },
  };
  fake = await startFake(join(dir.path, "core"), extra);
  return fake.client();
}

/** The owner with a session here, a guest lending C:\proj with a session there, and a device of full access. */
async function setup(allowBypass: boolean) {
  const owner = await start(allowBypass);
  const home = join(dir.path, "home");
  mkdirSync(home);
  const here = (await ask(owner, { type: "create_session", cwd: home })).session.id as string;
  const guest = await paired(owner, "box", { worker: true });
  await ask(guest, { type: "offer_worker", name: "box", os: "linux", root: "/proj" });
  const theirs = (await ask(guest, { type: "create_session", cwd: "/proj/app", worker: "box" })).session.id as string;
  const laptop = await paired(owner, "laptop", { reach: "all" });
  return { owner, guest, laptop, here, theirs, home };
}

test("on the core's machine yolo needs [core] yolo, and then a person there or a device of full access may set it", async () => {
  const off = await setup(false);
  expect(await refusal(yolo(off.owner, off.here))).toBe("forbidden: yolo is off on this core");
  expect(await refusal(yolo(off.laptop, off.here))).toBe("forbidden: yolo is off on this core");
  await fake!.core.stop();
  fake = undefined;
  for (const d of open.splice(0)) d.close();
  dir[Symbol.dispose]();
  const on = await setup(true);
  await yolo(on.owner, on.here);
  expect(await modeOf(on.owner, on.here)).toBe(YOLO);
  await ask(on.owner, { type: "configure_agent", session: on.here, mode: "default" });
  await yolo(on.laptop, on.here);
  expect(await modeOf(on.owner, on.here)).toBe(YOLO);
  // A guest never reaches a session on the owner's machine, yolo or not.
  expect(await refusal(yolo(on.guest, on.here))).toStartWith("forbidden:");
});

test("on another computer only that computer sets yolo, a guest included, whatever [core] yolo says", async () => {
  const { owner, guest, laptop, theirs } = await setup(false);
  const there = "forbidden: only that computer can turn on yolo there";
  expect(await refusal(yolo(owner, theirs))).toBe(there);
  expect(await refusal(yolo(laptop, theirs))).toBe(there);
  await yolo(guest, theirs);
  expect(await modeOf(guest, theirs)).toBe(YOLO);
  // Another device prompts it as it stands: the mode stays the computer's choice.
  await ask(owner, { type: "prompt", session: theirs, text: "hello" });
  expect(await modeOf(owner, theirs)).toBe(YOLO);
  // A new session like it keeps yolo only when that computer makes it.
  const again = (await ask(guest, { type: "create_session", cwd: "/proj/app", worker: "box", like: theirs })).session;
  expect(again.agents[0].mode).toBe(YOLO);
  const byOwner = (await ask(owner, { type: "create_session", cwd: "/proj/app", worker: "box", like: theirs })).session;
  expect(byOwner.agents[0].mode).toBe("default");
});

test("[agent] mode yolo never reaches a session on another computer", async () => {
  dir = tempDir();
  fake = await startFake(join(dir.path, "core"), {
    remote: { listen: "127.0.0.1:0" },
    remoteLayer: remoteLayer(),
    flags: { allowBypass: true, keepApiKey: false },
    defaults: { mode: YOLO },
  });
  const owner = await fake.client();
  const home = join(dir.path, "home");
  mkdirSync(home);
  const here = (await ask(owner, { type: "create_session", cwd: home })).session;
  expect(here.agents[0].mode).toBe(YOLO);
  const guest = await paired(owner, "box", { worker: true });
  await ask(guest, { type: "offer_worker", name: "box", os: "linux", root: "/proj" });
  const theirs = (await ask(guest, { type: "create_session", cwd: "/proj/app", worker: "box" })).session;
  expect(theirs.agents[0].mode).toBe("default");
});

test("a core started again with yolo off resumes its own sessions out of yolo, and one on another computer as it was", async () => {
  const { owner, guest, here, theirs } = await setup(true);
  await yolo(owner, here);
  await yolo(guest, theirs);
  for (const d of open.splice(0)) d.close();
  await fake!.core.stop();
  const again = await start(false, true);
  expect(await modeOf(again, here)).toBe("default");
  expect(await modeOf(again, theirs)).toBe(YOLO);
});
