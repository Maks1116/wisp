import { expect, test } from "bun:test";
import type { WorkerInfo } from "../src/protocol.ts";
import { handle } from "../src/tui/input.ts";
import { workersArrived } from "../src/tui/workers.ts";
import type { State } from "../src/tui/state.ts";
import { press, typeText, fakeBackend, send } from "./support/tui-pickers.ts";
import { feed, NOW, session, shot, testState } from "./support/tui.ts";

const BOX: WorkerInfo = { name: "anns-laptop", os: "win32", root: "C:\\Users\\ann\\project", device: "d4e5f6", shell: "pwsh" };
const PI: WorkerInfo = { name: "pi", os: "linux", root: "/srv/work", device: "a1b2c3" };

function fresh(workers: WorkerInfo[] = [BOX, PI]) {
  const state = testState(110, 20);
  state.local = true;
  workersArrived(state, { profiles: [], workers } as never);
  return state;
}

const type = async (state: State, text: string) => {
  const { backend } = fakeBackend(state);
  await typeText(state, backend, text);
  return send(state, backend, press("enter"));
};

test("/worker lists this machine first, then each connected worker with its OS and folder, and picks one", async () => {
  const state = fresh();
  await type(state, "/worker");
  expect(state.panel?.kind).toBe("worker");
  expect(shot(state).text).toMatchSnapshot();
  handle(state, press("down"));
  handle(state, press("enter"));
  expect(state.newWorker).toBe("anns-laptop");
  expect(state.newCwd).toBe(BOX.root);
  expect(shot(state).text).toContain("on anns-laptop  Windows");
});

test("a new session's prompt goes to the worker, and a folder outside its root is refused here with the text kept", async () => {
  const state = fresh();
  await type(state, "/worker anns-laptop D:\\other");
  expect(state.notice?.text).toContain("must be inside anns-laptop's folder C:\\Users\\ann\\project");
  expect(state.newWorker).toBeUndefined();
  await type(state, "/worker anns-laptop c:/users/ann/project/app");
  expect(state.newCwd).toBe("c:/users/ann/project/app");
  expect(await type(state, "hello")).toEqual([{ kind: "prompt", session: undefined, cwd: "c:/users/ann/project/app", text: "hello", worker: "anns-laptop" }]);
  await type(state, "/worker pi /srv/work/../etc");
  expect(state.notice?.text).toContain("must be inside pi's folder /srv/work");
  await type(state, "/worker here");
  expect(state.newWorker).toBeUndefined();
  expect(state.newCwd).toBe(state.cwd);
});

test("a worker that went away is not offered, and a new session meant for it waits with the reason", async () => {
  const state = fresh();
  await type(state, "/worker pi");
  workersArrived(state, { profiles: [], workers: [BOX] } as never);
  expect(await type(state, "hello")).toEqual([]);
  expect(state.notice?.text).toBe("pi is not connected now: /worker picks another place");
  expect(state.editor.text).toBe("hello");
  state.editor = { text: "", cursor: 0 };
  await type(state, "/worker");
  expect(shot(state).text).not.toContain("pi ");
});

test("a worker session names its worker in the sidebar and the bar, and says when the worker is away", async () => {
  const state = fresh([BOX]);
  const info = { ...session("s1", "C:\\Users\\ann\\project", "fix the build", NOW), worker: "anns-laptop" };
  state.sessions.push(info);
  state.open = "s1";
  feed(state, "s1", [
    { type: "session_created", cwd: info.cwd, title: info.title, worker: { name: "anns-laptop", os: "win32", device: "d4e5f6" } },
    { type: "agent_added", agent: "a1", backend: "claude" },
  ]);
  expect(shot(state).text).toMatchSnapshot();
  workersArrived(state, { profiles: [] } as never);
  state.local = true;
  const away = shot(state);
  expect(away.text).toContain("on anns-laptop  Windows  away");
  expect(away.grid.roleOf("away")).toContain("warn");
  expect(await type(state, "go on")).toEqual([{ kind: "prompt", session: "s1", cwd: state.cwd, text: "go on" }]);
  expect(state.notice?.text).toBe("anns-laptop is away: its tool calls fail until it is back");
});

test("the worker segment can be left out of the bar like any other", () => {
  const state = testState(110, 20, { layout: { status: ["model", "folder"] } });
  state.newWorker = "pi";
  workersArrived(state, { profiles: [], workers: [PI] } as never);
  expect(shot(state).text.split("\n").at(-1)).not.toContain("on pi");
});
