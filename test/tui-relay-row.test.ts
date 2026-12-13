import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { connect } from "../src/client/connection.ts";
import { remoteLayer } from "../src/core/remote.ts";
import { startLink } from "../src/tui/link.ts";
import { openSettings } from "../src/tui/settings-screen.ts";
import { initialState } from "../src/tui/state.ts";
import { frame } from "../src/tui/views/frame.ts";
import { type FakeCore, startFake, tempDir } from "./support/harness.ts";
import { relay } from "./support/relay.ts";
import { testSettings } from "./support/tui.ts";

let dir: ReturnType<typeof tempDir>;
let fake: FakeCore | undefined;
const stops: (() => unknown)[] = [];

afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop();
  await fake?.core.stop();
  fake = undefined;
  dir[Symbol.dispose]();
});

async function until(check: () => boolean, ms = 6000) {
  for (const end = Date.now() + ms; !check(); await Bun.sleep(10)) if (Date.now() > end) throw new Error("timed out");
}

test("the settings screen's relay row follows the core's link to the relay as it comes and goes, without reopening", async () => {
  dir = tempDir();
  let r = relay();
  const port = Number(new URL(r.url).port);
  stops.push(() => r.stop());
  fake = await startFake(join(dir.path, "core"), {
    remote: { relay: r.url },
    remoteLayer: remoteLayer({ relayBackoff: { minMs: 30, maxMs: 200 } }),
  });
  const state = initialState(testSettings(), { width: 110, height: 60 }, dir.path, dir.path);
  const link = startLink(state, { connect: () => connect(fake!.socket, "test ui"), changed: () => {} });
  stops.push(() => link.stop());
  await until(() => state.connection.state === "connected");
  const effects: Parameters<typeof openSettings>[1] = [];
  openSettings(state, effects);
  for (const e of effects) await link.run(e);
  const row = () =>
    frame(state)
      .grid.rows()
      .find((l) => l.includes(" relay  "))
      ?.trim();
  await until(() => row() === `relay             ${r.url}, connected`);
  expect(frame(state).grid.roleOf(`${r.url}, connected`)).toBe("success");

  r.stop();
  await until(() => row()?.startsWith(`relay             ${r.url}, not connected`) ?? false);
  expect(frame(state).grid.roleOf(`${r.url}, not connected`)).toBe("warn");

  r = relay({ port }, r.dir);
  await until(() => row() === `relay             ${r.url}, connected`, 8000);
  expect(state.settingsView).toBeDefined();
});
