import { afterEach, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readConfig } from "../src/core/config.ts";
import { remoteLayer } from "../src/core/remote.ts";
import type { RequestBody } from "../src/protocol.ts";
import { type FakeCore, startFake, tempDir, type Watched } from "./support/harness.ts";
import { type Device, device } from "./support/remote.ts";

let dir: ReturnType<typeof tempDir>;
let fake: FakeCore | undefined;
const open: Device[] = [];
const EMAIL = "owner@example.test";

afterEach(async () => {
  for (const d of open.splice(0)) d.close();
  await fake?.core.stop();
  fake = undefined;
  dir[Symbol.dispose]();
});

/** A core with a config file, an account with an email, and a phone paired by ticket. */
async function setup(toml: string) {
  dir = tempDir();
  const path = join(dir.path, "config.toml");
  writeFileSync(path, toml);
  const read = readConfig(path, false);
  if (!read.ok) throw new Error(read.problem);
  fake = await startFake(join(dir.path, "core"), {
    ...read.config,
    config: path,
    reload: () => readConfig(path, false),
    watchMs: 10_000,
    account: async () => ({ email: EMAIL, organization: `${EMAIL}'s Organization`, plan: "max" }),
    remoteLayer: remoteLayer(),
  });
  const owner = await fake.client();
  const { ticket } = (await owner.request({ type: "create_ticket" })) as unknown as { ticket: string };
  const phone = await device({ ticket, name: "phone" });
  open.push(phone);
  await phone.next((m) => m.type === "welcome");
  return { path, owner, phone };
}

const ask = (c: Watched | Device, body: RequestBody) => c.request(body) as Promise<any>;
const failing = (p: Promise<unknown>) =>
  p.then(
    () => new Error("it was not refused"),
    (e: unknown) => e,
  );

test("no email in pushed profiles, core_info or agent_options to a device unless showEmail is on", async () => {
  const { owner, phone } = await setup('[remote]\nlisten = "127.0.0.1:0"\n');
  const { session } = await ask(phone, { type: "create_session", cwd: dir.path });
  const options = await ask(phone, { type: "agent_options", session: session.id });
  expect(JSON.stringify(options)).not.toContain(EMAIL);
  await ask(owner, { type: "set_config", edit: { table: "agent", key: "model", value: "fake-2" } });
  await phone.next((m) => m.type === "core_info");
  await phone.next((m) => m.type === "profiles");
  expect(JSON.stringify(phone.seen)).not.toContain(EMAIL);
});

test("with showEmail on, a device sees the account's email", async () => {
  const { phone } = await setup('[remote]\nlisten = "127.0.0.1:0"\nshowEmail = true\n');
  const info = await ask(phone, { type: "core_info" });
  expect(info.profiles[0].account.email).toBe(EMAIL);
});

test("set_config from a device: a list with one local-only edit is refused whole and the file is untouched", async () => {
  const toml = '[remote]\nlisten = "127.0.0.1:0"\n\n[agent]\nmodel = "fake-1"\n';
  const { path, phone } = await setup(toml);
  const edits = [
    { table: "agent", key: "model", value: "fake-2" },
    { table: "remote", key: "listen", value: "0.0.0.0:7000" },
  ];
  expect(await failing(ask(phone, { type: "set_config", edits }))).toMatchObject({ code: "local_only" });
  expect(await failing(ask(phone, { type: "set_config", edit: edits[1]! }))).toMatchObject({ code: "local_only" });
  expect(readFileSync(path, "utf8")).toBe(toml);
  await ask(phone, { type: "set_config", edits: [edits[0]!, { table: "agent", key: "effort", value: "high" }] });
  expect(readFileSync(path, "utf8")).toContain('model = "fake-2"');
});
