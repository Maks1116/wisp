import { expect, test } from "bun:test";
import { hostname } from "node:os";
import { scoped } from "../src/tui/cores.ts";
import { handle } from "../src/tui/input.ts";
import { uiFlags } from "../src/tui/main.ts";
import { markOf, type State } from "../src/tui/state.ts";
import { sidebarRows } from "../src/tui/views/sidebar.ts";
import { shot } from "./support/tui.ts";
import { useCores } from "./support/tui-cores.ts";

const { setup, until, k, connected } = useCores();

test("wisp ui --local and --core each pick the cores, and not both", () => {
  expect(uiFlags(["--local"]).local).toBe(true);
  expect(uiFlags([]).local).toBe(false);
  expect(() => uiFlags(["--core", "home", "--local"])).toThrow("give one of them");
});

test("every paired core is dialled on its own link: one that never answers holds up neither the local core nor the others", async () => {
  const { state } = await setup(
    ["home", "lab"],
    [{ name: "silent", connect: () => new Promise(() => {}), card: { name: "silent", key: "ab".repeat(32) } }],
  );
  await until(() => connected(state, "") && connected(state, "home") && connected(state, "lab"));
  expect(state.cores.get("silent")!.connection.state).toBe("connecting");
  const headings = sidebarRows(state, 40)
    .filter((r) => r.heading)
    .map((r) =>
      r.line
        .map((s) => s.text)
        .join("")
        .replace(/ ─+$/, ""),
    );
  expect(headings).toEqual(["this machine", "home", "lab", "silent connecting"]);
});

test("sessions stay per core: each core's list is its own, and the keys walk across cores in sidebar order", async () => {
  const { state } = await setup(["home"]);
  await until(() => connected(state, "") && connected(state, "home"));
  expect(state.cores.get("")!.sessions.map((s) => s.title)).toEqual(["here work"]);
  expect(state.cores.get("home")!.sessions.map((s) => s.title)).toEqual(["home work"]);
  expect(state.cores.get("home")!.graphics.local).toBe(false);
  expect(state.cores.get("home")!.graphics).not.toBe(state.cores.get("")!.graphics);
  state.open = undefined;
  const walked: string[] = [];
  for (let i = 0; i < 6; i++) {
    k(state, "down", { alt: true });
    walked.push(
      `${state.at || "local"}:${state.open === undefined ? "folder" : state.sessions.find((s) => s.id === state.open)!.title}`,
    );
  }
  // Each computer's row is a stop too, before its folders.
  expect(walked).toEqual([
    "local:here work",
    "home:folder",
    "home:folder",
    "home:home work",
    "local:folder",
    "local:folder",
  ]);
  expect(state.onComputer).toBeUndefined();
});

test("what the person does goes to the core of the open session: a new session is made there, and alt+n moves on to the next core", async () => {
  const { state, links, cores } = await setup(["home"]);
  await until(() => connected(state, "") && connected(state, "home"));
  const home = state.cores.get("home")!.sessions[0]!.id;
  for (const effect of handle(state, { type: "mouse", button: "left", release: false, x: 1, y: rowOf(state, home) }))
    await links.run(effect);
  expect(state.at).toBe("home");
  state.open = undefined;
  await links.run({ kind: "prompt", text: "on home", cwd: state.newCwd });
  const listed = await cores.home!.owner.request({ type: "list_sessions" });
  expect(listed.sessions.length).toBe(2);
  k(state, "n", { alt: true });
  expect(state.at).toBe("");
  expect(state.open).toBeUndefined();
});

test("marks show for sessions on a core that is not open", async () => {
  const { state, cores } = await setup(["home"]);
  await until(() => connected(state, "") && connected(state, "home"));
  const id = state.cores.get("home")!.sessions[0]!.id;
  await cores.home!.owner.request({ type: "prompt", session: id, text: "write" });
  const home = scoped(state, "home");
  await until(() => markOf(home, home.sessions.find((s) => s.id === id)!) === "waiting");
  expect(state.at).toBe("");
  const row = sidebarRows(state, 40).find((r) => r.session === id)!;
  expect(row.line[1]!.style?.fg).toBe("warn");
});

test("a core that goes away is shown lost under its heading, and one that refuses this device says why, while the others carry on", async () => {
  const { state, cores } = await setup(["home", "lab"]);
  await until(() => connected(state, "") && connected(state, "home") && connected(state, "lab"));
  const devices = (await cores.lab!.owner.request({ type: "list_devices" } as never)) as unknown as {
    devices: { id: string }[];
  };
  await cores.lab!.owner.request({ type: "revoke_device", device: devices.devices[0]!.id } as never);
  await until(() => state.cores.get("lab")!.connection.state === "removed");
  await cores.home!.fake.core.stop();
  await until(() => state.cores.get("home")!.connection.state === "lost");
  expect(state.cores.get("")!.connection.state).toBe("connected");
  const lost = state.cores.get("home")!.connection;
  state.now = lost.retryAt! - 2500;
  expect(
    shot(state)
      .text.replaceAll(hostname(), "HOST")
      .replace(/\/tmp\/wisp-\w{6}/g, "/tmp/wisp-T"),
  ).toMatchSnapshot();
});

function rowOf(state: State, session: string) {
  return sidebarRows(state, 90).findIndex((r) => r.session === session);
}
