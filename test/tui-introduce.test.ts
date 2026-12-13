import { expect, test } from "bun:test";
import { join } from "node:path";
import { knownCores } from "../src/client/cores.ts";
import { deviceKey } from "../src/client/identity.ts";
import { switchCore } from "../src/tui/cores.ts";
import { shortKey } from "../src/tui/offer.ts";
import { openDevices } from "../src/tui/devices.ts";
import type { IntroducedCore } from "../src/protocol.ts";
import { toHex } from "../src/wire/bytes.ts";
import { startFake } from "./support/harness.ts";
import { device } from "./support/remote.ts";
import { shot } from "./support/tui.ts";
import { useCores } from "./support/tui-cores.ts";
import type { Effect, State } from "../src/tui/state.ts";

const { setup, until, k, connected, listening, path } = useCores();

const ask = (c: { request(body: never): Promise<unknown> }, body: unknown) => c.request(body as never) as Promise<any>;
const urlOf = async (owner: { request(body: never): Promise<unknown> }) => `ws://${(await ask(owner, { type: "core_info" })).remote.address}/`;

async function runAll(links: { run(e: Effect): unknown }, effects: Effect[]) {
  for (const effect of effects) await links.run(effect);
}

/** The devices screen of `core`, listed. */
async function devicesOf(state: State, links: { run(e: Effect): unknown }, core: string) {
  switchCore(state, core);
  const effects: Effect[] = [];
  openDevices(state, effects);
  await runAll(links, effects);
  await until(() => !!state.devicesView?.devices);
}

test("let a device into my other cores: each core picked approves its key, then the core of the screen tells it", async () => {
  const { state, links, cores, localOwner } = await setup(["home", "lab"], [], ["home"]);
  await until(() => connected(state, "") && connected(state, "home") && connected(state, "lab"));
  const { ticket } = await ask(cores.home!.owner, { type: "create_ticket" });
  const tablet = await device({ ticket, name: "tablet", url: await urlOf(cores.home!.owner) });
  await tablet.next((m) => m.type === "welcome");
  await devicesOf(state, links, "home");
  const view = state.devicesView!;
  await until(() => !!view.devices?.some((d) => d.name === "tablet"));
  const target = view.devices!.find((d) => d.name === "tablet")!;
  view.selected = `device.${target.id}`;
  await runAll(links, k(state, "i"));
  const intro = view.introduce!;
  await until(() => intro.rows.every((r) => r.status !== "checking"));
  expect(intro.rows.map((r) => [r.name, r.status])).toEqual([
    ["this machine", "ready"],
    ["lab", "this device may not approve others there"],
  ]);
  expect(shot(state).text).toMatchSnapshot();
  k(state, "down");
  k(state, "space");
  expect(intro.rows[1]!.picked).toBe(false);
  k(state, "up");
  k(state, "space");
  await runAll(links, k(state, "enter"));
  await until(() => !!intro.result);
  expect(intro.rows[0]!.outcome).toEqual({ text: "approved", ok: true });
  expect(intro.result).toEqual({ text: "tablet was told just now and asks its person before keeping them", ok: true });
  const said = (await tablet.next((m) => m.type === "introduced")) as unknown as { by: string; cores: IntroducedCore[] };
  const localKey = (await ask(localOwner, { type: "core_info" })).remote.key;
  expect(said.by).toBe("laptop");
  expect(said.cores.map((c) => c.key)).toEqual([localKey]);
  expect(said.cores[0]!.addresses).toEqual([await urlOf(localOwner)]);
  const local = await ask(localOwner, { type: "list_devices" });
  expect(local.devices.map((d: { key: string; approver: boolean }) => [d.key, d.approver])).toEqual([[target.key, false]]);
  tablet.close();
});

test("on a core elsewhere the approver flag is read-only, and its key says where it is changed", async () => {
  const { state, links, cores } = await setup(["home"], [], ["home"]);
  await until(() => connected(state, "") && connected(state, "home"));
  await devicesOf(state, links, "home");
  const me = state.devicesView!.devices![0]!;
  state.devicesView!.selected = `device.${me.id}`;
  expect(k(state, "a")).toEqual([]);
  expect(state.notice?.text).toBe("what a device may do is changed on home, the computer that runs Claude");
  expect(shot(state).text).toContain("What a device may do is changed on home, the computer that runs Claude.");
  expect(shot(state).text).not.toContain("may approve   ");
  expect((await ask(cores.home!.owner, { type: "list_devices" })).devices[0].approver).toBe(true);
});

/** An introduction from home's owner to this client: lab is new, the rest are not. */
async function offered() {
  const ctx = await setup(["home"]);
  const { state, cores, folder } = ctx;
  await until(() => connected(state, "") && connected(state, "home"));
  const lab = await startFake(join(path(), "lab"), listening());
  const labOwner = await lab.client();
  await ask(labOwner, { type: "approve_device", key: toHex(deviceKey(folder).publicKey), name: "laptop" });
  const labCard = { name: "lab", key: (await ask(labOwner, { type: "core_info" })).remote.key, addresses: [await urlOf(labOwner)] };
  const homeKey = knownCores(folder)[0]!.key;
  const me = (await ask(cores.home!.owner, { type: "list_devices" })).devices[0].id;
  await ask(cores.home!.owner, { type: "introduce", device: me, cores: [labCard, { name: "home", key: "cd".repeat(32) }, { name: "old home", key: homeKey }] });
  await until(() => !!state.offers?.length);
  return { ...ctx, lab, labCard };
}

test("an introduction is shown, with each core's key and how it stands here, and nothing is kept before the person agrees", async () => {
  const { state, folder, lab, links, labCard } = await offered();
  const keys = [labCard.key, knownCores(folder)[0]!.key].map(shortKey);
  expect(shot(state).text.replace(keys[0]!, "lab's key here").replace(keys[1]!, "home's key")).toMatchSnapshot();
  expect(state.cores.has("lab")).toBe(false);
  expect(knownCores(folder).map((c) => c.name)).toEqual(["home"]);
  await runAll(links, k(state, "y"));
  expect(state.offers).toEqual([]);
  expect(knownCores(folder).map((c) => [c.name, c.key])).toEqual([["home", knownCores(folder)[0]!.key], ["lab", labCard.key]]);
  await until(() => state.cores.get("lab")?.connection.state === "connected");
  await lab.core.stop();
});

test("declining an introduction keeps nothing", async () => {
  const { state, folder, lab, links } = await offered();
  await runAll(links, k(state, "n"));
  expect(state.offers).toEqual([]);
  expect(state.cores.has("lab")).toBe(false);
  expect(knownCores(folder).map((c) => c.name)).toEqual(["home"]);
  await lab.core.stop();
});
