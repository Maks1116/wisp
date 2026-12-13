import { expect, test } from "bun:test";
import { channel } from "../src/client/channel.ts";
import { connect } from "../src/client/connection.ts";
import { knownCores, rememberCore } from "../src/client/cores.ts";
import { deviceKey } from "../src/client/identity.ts";
import type { Connection } from "../src/client/lines.ts";
import { addCore, scoped, switchCore } from "../src/tui/cores.ts";
import { openDevices } from "../src/tui/devices.ts";
import { type OtherCore, startLinks } from "../src/tui/links.ts";
import { cardOf, remember } from "../src/tui/main.ts";
import { runPicker } from "../src/tui/pickers.ts";
import { type Effect, initialState, type State } from "../src/tui/state.ts";
import { device } from "./support/remote.ts";
import { testSettings } from "./support/tui.ts";
import { useCores } from "./support/tui-cores.ts";

const { setup, until, k, connected } = useCores();
const ask = (c: { request(body: never): Promise<unknown> }, body: unknown) => c.request(body as never) as Promise<any>;
const urlOf = async (owner: { request(body: never): Promise<unknown> }) =>
  `ws://${(await ask(owner, { type: "core_info" })).remote.address}/`;
const runAll = async (links: { run(e: Effect): unknown }, effects: Effect[]) => {
  for (const effect of effects) await links.run(effect);
};
const meOn = async (owner: { request(body: never): Promise<unknown> }) =>
  (await ask(owner, { type: "list_devices" })).devices[0].id as string;

/** A core that takes the connection and then answers only what `answers` gives, the rest never. */
function silent(name: string, answers: Record<string, unknown> = {}, pushes: unknown[] = []): OtherCore {
  const never = {
    async *[Symbol.asyncIterator]() {
      await new Promise(() => {});
    },
  };
  const pushed = {
    async *[Symbol.asyncIterator]() {
      for (const p of pushes) {
        await Bun.sleep(5);
        yield p;
      }
      await new Promise(() => {});
    },
  };
  const conn = {
    welcome: { type: "welcome", user: "me", local: false },
    request: (body: { type: string }) =>
      body.type in answers ? Promise.resolve(answers[body.type]) : new Promise(() => {}),
    updates: never,
    status: pushed,
    limits: {},
    profileLimits: {},
    agentDefaults: {},
    close() {},
    closed: new Promise(() => {}),
  } as unknown as Connection;
  return { name, connect: async () => conn, card: { name, key: "ef".repeat(32), addresses: ["ws://127.0.0.1:9/"] } };
}

test("under --core, an introduced core kept here with another key is a conflict, and agreeing leaves its pinned key", async () => {
  const { cores, folder } = await setup(["home", "lab"]);
  const home = knownCores(folder).find((c) => c.name === "home")!;
  const lab = knownCores(folder).find((c) => c.name === "lab")!;
  const state = initialState(testSettings(), { width: 90, height: 24 }, folder, folder);
  const links = startLinks(
    state,
    { connect: () => connect(channel(home, deviceKey(folder), "test ui"), "test ui"), changed: () => {}, core: "home" },
    [],
    { card: cardOf(home), remember: remember(folder), stored: () => knownCores(folder) },
  );
  try {
    await until(() => state.connection.state === "connected");
    await ask(cores.home!.owner, {
      type: "introduce",
      device: await meOn(cores.home!.owner),
      cores: [{ name: "lab", key: "cd".repeat(32) }],
    });
    await until(() => !!state.offers?.length);
    expect(state.offers![0]!.cores.map((c) => c.standing)).toEqual(["conflict"]);
    await runAll(links, k(state, "y"));
    expect(knownCores(folder).find((c) => c.name === "lab")!.key).toBe(lab.key);
    expect(() => rememberCore(folder, { ...lab, key: "cd".repeat(32) })).toThrow(
      "lab is kept already with another key",
    );
  } finally {
    links.stop();
  }
});

test("only the newest introduction through a core waits, and one naming a core twice or with a bad key is dropped with a notice, nothing kept or dialled", async () => {
  const pushes = [
    { type: "introduced", by: "first", cores: [{ name: "first", key: "12".repeat(32) }] },
    { type: "introduced", by: "second", cores: [{ name: "second", key: "34".repeat(32) }] },
    {
      type: "introduced",
      by: "bad",
      cores: [
        { name: "twice", key: "56".repeat(32) },
        { name: "Twice ", key: "78".repeat(32) },
      ],
    },
    { type: "introduced", by: "bad", cores: [{ name: "far", key: "not hex", addresses: ["file:///etc"] }] },
  ];
  const { state, folder } = await setup([], [silent("carrier", { list_sessions: { sessions: [] } }, pushes)]);
  await until(() => state.notice?.text.includes("dropped") === true && state.offers?.length === 1);
  expect(state.offers!.map((o) => [o.via, o.by, o.cores.map((c) => c.core.name)])).toEqual([
    ["carrier", "second", ["second"]],
  ]);
  expect(state.notice!.text).toStartWith("an introduction through carrier was dropped: ");
  expect(knownCores(folder)).toEqual([]);
  expect([...state.cores.keys()].sort()).toEqual(["", "carrier"]);
});

test("an introduced core that answers with another key than introduced is refused once kept", async () => {
  const { state, cores, folder, links } = await setup(["home", "lab"]);
  await until(() => connected(state, "") && connected(state, "home"));
  await ask(cores.home!.owner, {
    type: "introduce",
    device: await meOn(cores.home!.owner),
    cores: [{ name: "posing", key: "56".repeat(32), addresses: [await urlOf(cores.lab!.owner)] }],
  });
  await until(() => !!state.offers?.length);
  expect(state.cores.has("posing")).toBe(false);
  await runAll(links, k(state, "y"));
  expect(knownCores(folder).find((c) => c.name === "posing")?.key).toBe("56".repeat(32));
  await until(() => state.cores.get("posing")?.connection.state === "refused");
});

test("a core that connects and then never answers ends its probe and its approval with a deadline, and the rest is still introduced", async () => {
  const { state, links, cores, localOwner } = await setup(
    ["home"],
    [silent("mute", { core_info: {}, list_devices: { devices: [] }, list_sessions: { sessions: [] } }), silent("deaf")],
    ["home"],
    { askMs: 300 },
  );
  await until(() => connected(state, "") && connected(state, "home"));
  const { ticket } = await ask(cores.home!.owner, { type: "create_ticket" });
  const tablet = await device({ ticket, name: "tablet", url: await urlOf(cores.home!.owner) });
  await tablet.next((m) => m.type === "welcome");
  switchCore(state, "home");
  const effects: Effect[] = [];
  openDevices(state, effects);
  await runAll(links, effects);
  const view = state.devicesView!;
  await until(() => !!view.devices?.some((d) => d.name === "tablet"));
  view.selected = `device.${view.devices!.find((d) => d.name === "tablet")!.id}`;
  await runAll(links, k(state, "i"));
  const intro = view.introduce!;
  await until(() => intro.rows.every((r) => r.status !== "checking"));
  expect(intro.rows.map((r) => [r.name, r.status])).toEqual([
    ["this machine", "ready"],
    ["mute", "ready"],
    ["deaf", "no answer in time"],
  ]);
  for (const row of intro.rows.slice(0, 2)) row.picked = true;
  await runAll(links, k(state, "enter"));
  await until(() => !!intro.result);
  expect(intro.rows.map((r) => r.outcome?.text)).toEqual(["approved", "not approved: no answer in time", undefined]);
  expect(intro.result!.ok).toBe(true);
  expect((await ask(localOwner, { type: "list_devices" })).devices.length).toBe(1);
  tablet.close();
});

test("on a core elsewhere the approval really runs, and a core that already lets the device in is left unchanged and still introduced", async () => {
  const { state, links, cores, localOwner } = await setup(["home", "lab"], [], ["home", "lab"]);
  await until(() => connected(state, "") && connected(state, "home") && connected(state, "lab"));
  const { ticket } = await ask(cores.home!.owner, { type: "create_ticket" });
  const tablet = await device({ ticket, name: "tablet", url: await urlOf(cores.home!.owner) });
  await tablet.next((m) => m.type === "welcome");
  switchCore(state, "home");
  const effects: Effect[] = [];
  openDevices(state, effects);
  await runAll(links, effects);
  const view = state.devicesView!;
  await until(() => !!view.devices?.some((d) => d.name === "tablet"));
  const target = view.devices!.find((d) => d.name === "tablet")!;
  await ask(localOwner, { type: "approve_device", key: target.key, name: "old tablet", approver: true });
  view.selected = `device.${target.id}`;
  await runAll(links, k(state, "i"));
  const intro = view.introduce!;
  await until(() => intro.rows.every((r) => r.status !== "checking"));
  expect(intro.rows.map((r) => [r.name, r.status, r.already])).toEqual([
    ["this machine", "ready", true],
    ["lab", "ready", false],
  ]);
  for (const row of intro.rows) row.picked = true;
  await runAll(links, k(state, "enter"));
  await until(() => !!intro.result);
  expect(intro.rows.map((r) => r.outcome?.text)).toEqual(["already lets it in", "approved"]);
  expect(
    (await ask(localOwner, { type: "list_devices" })).devices.map((d: { name: string; approver: boolean }) => [
      d.name,
      d.approver,
    ]),
  ).toEqual([["old tablet", true]]);
  expect(
    (await ask(cores.lab!.owner, { type: "list_devices" })).devices.find((d: { key: string }) => d.key === target.key),
  ).toMatchObject({ name: "tablet", approver: false });
  const said = (await tablet.next((m) => m.type === "introduced")) as unknown as { cores: { name: string }[] };
  expect(said.cores.length).toBe(2);
  tablet.close();
});

test("a picker's list that comes back after switching cores is not put into the picker of the core now shown", async () => {
  const state = initialState(testSettings(), { width: 90, height: 24 }, "/tmp", "/tmp");
  addCore(state, "home");
  state.panel = { kind: "model", title: "Model", selected: 0 } as State["panel"];
  let answer!: (c: unknown) => void;
  const backend = { options: () => new Promise((r) => (answer = r)) } as never;
  const run = runPicker(scoped(state, "home"), { kind: "load", panel: "model" }, backend, async () => "s1");
  await Bun.sleep(1);
  answer({ models: [{ id: "elsewhere", name: "Elsewhere", description: "", efforts: [] }], modes: [] });
  await run;
  expect(state.panel!.rows).toBeUndefined();
  expect(scoped(state, "home").choices.get("s1")?.models[0]?.id).toBe("elsewhere");
});

test("a prompt that fails after switching cores is not put into the other core's box, and its text is said instead", async () => {
  const { state, links } = await setup(["home"]);
  await until(() => connected(state, "") && connected(state, "home"));
  switchCore(state, "home");
  const sent = links.run({ kind: "prompt", session: "no-such-session", cwd: "/tmp", text: "meant for home" });
  switchCore(state, "");
  await sent;
  expect(state.editor.text).toBe("");
  expect(state.notice?.detail).toBe("not sent: meant for home");
});
