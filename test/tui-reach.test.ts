import { afterEach, expect, test } from "bun:test";
import { mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { channel } from "../src/client/channel.ts";
import { connect } from "../src/client/connection.ts";
import { OWN_FORBIDDEN, replyText } from "../src/client/reach.ts";
import { remoteLayer } from "../src/core/remote.ts";
import { pairInvite } from "../src/tui/join.ts";
import { joinEffects } from "../src/tui/join-effects.ts";
import { runJoinEffect } from "../src/tui/join-app.ts";
import { handle } from "../src/tui/input.ts";
import { startLinks } from "../src/tui/links.ts";
import { initialState, type State } from "../src/tui/state.ts";
import { settingsRows } from "../src/tui/views/settings.ts";
import { workerPushed, workersArrived } from "../src/tui/workers.ts";
import type { JoinTarget } from "../src/worker/join.ts";
import { startFake, tempDir, type FakeCore } from "./support/harness.ts";
import { fakeBackend, press, send, typeText } from "./support/tui-pickers.ts";
import { shot, testSettings, testState } from "./support/tui.ts";

const own = (w = { name: "anns-pc", os: "win32", root: "C:\\proj", device: "me1" }) => {
  const state = testState(110, 24);
  state.local = false;
  state.reach = "own";
  state.cwd = state.newCwd = "";
  state.device = { id: "me1", name: "anns-pc" };
  workerPushed(state, { type: "worker_joined", ...w, first: false } as never);
  return state;
};

test("a device that lends a folder starts every new session there, and is offered nothing it may not do", async () => {
  const state = own();
  expect([state.newWorker, state.newCwd]).toEqual(["anns-pc", "C:\\proj"]);
  const { backend } = fakeBackend(state);
  await typeText(state, backend, "/");
  const offered = state.panel!.rows!.map((r) => r.label);
  for (const hidden of ["/devices", "/invite", "/profile"]) expect(offered).not.toContain(hidden);
  state.panel = undefined;
  state.editor = { text: "/worker", cursor: 7 };
  expect(await send(state, backend, press("enter"))).toEqual([]);
  expect(state.notice?.text).toBe("there is only this machine: Claude works in the folder this computer lends");
  state.editor = { text: "/devices", cursor: 8 };
  await send(state, backend, press("enter"));
  expect(state.devicesView).toBeUndefined();
  state.settingsView = { selected: undefined, top: 0, info: { core: "abc", data: "", socket: "", profiles: [], defaults: { switchOnLimit: false, switchOrder: ["default"] }, allowBypass: false, keepApiKey: false } } as never;
  const text = settingsRows(state).map((r) => r.line.map((s) => s.text).join("")).join("\n");
  expect(text).not.toContain("Account");
  expect(text).not.toContain("Agent defaults");
  expect(text).toContain("Interface");
  expect(replyText(true, { code: "forbidden", message: "raw" })).toBe(OWN_FORBIDDEN);
  expect(replyText(false, { code: "forbidden", message: "raw" })).toBe("raw");
});

test("an own device shows its folder, not its own name, in the bar and the sidebar", () => {
  const state = own({ name: "anns-pc", os: "linux", root: "/home/ann/proj", device: "me1" });
  state.sessions = [{ id: "s1", cwd: "/home/ann/proj", title: "fix the build", createdAt: 1, updatedAt: 1, state: "idle", worker: "anns-pc", agents: [] } as never];
  state.sidebar = true;
  const s = shot(state).text;
  expect(s).not.toContain("on anns-pc");
  expect(s).toContain("fix the build  proj");
});

test("a device of all reach that offers a worker starts new sessions there by default, and may still pick", () => {
  const state = testState(110, 24);
  state.local = false;
  state.device = { id: "me1", name: "laptop" };
  workersArrived(state, { profiles: [], workers: [{ name: "box", os: "linux", root: "/srv", device: "x" }, { name: "laptop", os: "linux", root: "/home/me/code", device: "me1" }] } as never);
  expect([state.newWorker, state.newCwd]).toEqual(["laptop", "/home/me/code"]);
  state.editor = { text: "/worker box", cursor: 11 };
  handle(state, press("enter"));
  expect(state.newWorker).toBe("box");
  workersArrived(state, { profiles: [], workers: [{ name: "laptop", os: "linux", root: "/home/me/code", device: "me1" }] } as never);
  expect(state.newWorker).toBe("box");
});

test("an own device with no folder lent is asked to lend this one, and a prompt asks again with its text kept", () => {
  const state = testState(110, 24);
  state.local = false;
  state.reach = "own";
  workersArrived(state, { profiles: [] } as never);
  expect(state.joinView).toMatchObject({ here: true, step: "lend" });
  expect(shot(state).text).toContain("y - lend this folder   n - not now");
  expect(joinEffects(state, press("n"))).toEqual([{ kind: "joined", lend: false }]);
  state.joinView = undefined;
  state.editor = { text: "hello", cursor: 5 };
  handle(state, press("enter"));
  expect((state.joinView as { here?: boolean } | undefined)?.here).toBe(true);
  expect(state.editor.text).toBe("hello");
  expect(joinEffects(state, press("y"))).toEqual([{ kind: "joined", lend: true }]);
});

let dir: ReturnType<typeof tempDir> | undefined;
let fake: FakeCore | undefined;
const stops: (() => void)[] = [];
afterEach(async () => {
  for (const s of stops.splice(0)) s();
  await fake?.core.stop();
  dir?.[Symbol.dispose]();
  dir = undefined;
});

async function until(check: () => boolean, ms = 8000) {
  for (const end = Date.now() + ms; !check(); await Bun.sleep(5)) if (Date.now() > end) throw new Error("timed out");
}

test("against a real core an invited device is asked to lend, then works only in its folder and is refused the owner's sessions in words", async () => {
  dir = tempDir();
  fake = await startFake(join(dir.path, "core"), { remote: { listen: "127.0.0.1:0" }, remoteLayer: remoteLayer({ handshakeMs: 4000 }) });
  const owner = await fake.client();
  const mine = (await owner.request({ type: "create_session", cwd: dir.path })) as unknown as { session: { id: string } };
  const { ticket } = (await owner.request({ type: "create_ticket", worker: true })) as unknown as { ticket: string };
  const here = join(dir.path, "here");
  mkdirSync(here);
  const target = (await pairInvite(ticket, here)) as JoinTarget;
  expect(target.first?.welcome.reach).toBe("own");
  target.first?.close();
  delete target.first;
  const state: State = initialState(testSettings(), { width: 100, height: 30 }, here, dir.path);
  const links = startLinks(state, { connect: () => connect(channel(target.core, target.keyPair, "test"), "test"), changed: () => {}, core: target.core.name });
  stops.push(() => links.stop());
  await until(() => state.connection.state === "connected" && !!state.joinView);
  expect([state.reach, state.cwd, state.joinView?.here]).toEqual(["own", "", true]);
  state.joinView!.cwd = here;
  await runJoinEffect(state, { kind: "joined", lend: true }, () => {}, () => {});
  await until(() => state.newWorker !== undefined);
  expect([state.joinView, state.newCwd]).toEqual([undefined, realpathSync(here)]);
  links.run({ kind: "prompt", cwd: state.newCwd, text: "hello" });
  await until(() => state.sessions.length === 1);
  expect(state.sessions[0]).toMatchObject({ cwd: realpathSync(here), worker: state.newWorker });
  links.run({ kind: "open", session: mine.session.id });
  await until(() => state.notice?.text === OWN_FORBIDDEN);
}, 30_000);
