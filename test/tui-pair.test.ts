import { afterEach, expect, test } from "bun:test";
import { statSync } from "node:fs";
import { join } from "node:path";
import { channel, DIFFERED, firstOpen, KeyMismatch } from "../src/client/channel.ts";
import { coresCommand, pairCommand } from "../src/client/cli.ts";
import { connect, Unpaired } from "../src/client/connection.ts";
import { forgetCore, knownCores, rememberCore } from "../src/client/cores.ts";
import { deviceKey } from "../src/client/identity.ts";
import { remoteLayer } from "../src/core/remote.ts";
import type { Device, PendingDevice } from "../src/protocol.ts";
import { forgetPairing } from "../src/tui/forget.ts";
import { startLink } from "../src/tui/link.ts";
import { forgetHere } from "../src/tui/pairings.ts";
import { initialState, type State } from "../src/tui/state.ts";
import { frame } from "../src/tui/views/frame.ts";
import { type FakeCore, startFake, tempDir, type Watched } from "./support/harness.ts";
import { tcpProxy } from "./support/tcp-proxy.ts";
import { testSettings } from "./support/tui.ts";

let dir: ReturnType<typeof tempDir>;
let fake: FakeCore | undefined;
const stops: (() => void)[] = [];

afterEach(async () => {
  for (const stop of stops.splice(0)) stop();
  await fake?.core.stop();
  fake = undefined;
  dir[Symbol.dispose]();
});

async function until(check: () => boolean, ms = 4000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out");
    await Bun.sleep(5);
  }
}

/** A real core on a loopback listener, an owner on its socket, and an empty client folder. */
async function setup() {
  dir = tempDir();
  fake = await startFake(join(dir.path, "core"), {
    remote: { listen: "127.0.0.1:0" },
    remoteLayer: remoteLayer({ handshakeMs: 2000 }),
  });
  const owner = await fake.client();
  const info = await owner.request({ type: "core_info" });
  const folder = join(dir.path, "client");
  return { owner, address: info.remote!.address!, folder, lines: [] as string[] };
}

const quiet = (lines: string[], folder: string, answer = "y") => ({
  out: (l: string) => lines.push(l),
  err: (l: string) => lines.push(`err: ${l}`),
  folder,
  ask: async (q: string) => {
    lines.push(`ask: ${q}`);
    return answer;
  },
});

async function ticketPaired(owner: Watched, folder: string, name = "laptop", approver?: boolean) {
  const { ticket } = (await owner.request({
    type: "create_ticket",
    ...(approver === undefined ? {} : { approver }),
  } as never)) as unknown as { ticket: string };
  const lines: string[] = [];
  expect(await pairCommand([ticket, "--name", name, "--as", "home"], quiet(lines, folder))).toBe(0);
  return lines;
}

function remoteState(folder: string) {
  const core = knownCores(folder).find((c) => c.name === "home")!;
  const state = initialState(testSettings(), { width: 100, height: 30 }, "/elsewhere", "/elsewhere");
  const link = startLink(state, {
    connect: () => connect(channel(core, deviceKey(folder), "test ui"), "test ui"),
    changed: () => {},
    core: "home",
  });
  stops.push(() => link.stop());
  return { state, link };
}

test("a ticket pairs through wisp pair: the core is kept with its key, and the device key is the owner's alone", async () => {
  const { owner, folder } = await setup();
  const lines = await ticketPaired(owner, folder);
  expect(lines).toEqual(['paired as "laptop" with home. Open it with wisp ui --core home']);
  const [core] = knownCores(folder);
  expect(core!.name).toBe("home");
  expect(core!.addresses.join()).toMatch(/^ws:\/\/127\.0\.0\.1:\d+\/$/);
  expect(core!.key).toBe((await owner.request({ type: "core_info" })).remote!.key!);
  expect(statSync(join(folder, "device.key")).mode & 0o777).toBe(0o600);
  expect(statSync(join(folder, "cores.json")).mode & 0o777).toBe(0o600);
  expect(lines.join("\n")).not.toContain(Buffer.from(deviceKey(folder).privateKey).toString("hex"));
  const c = await connect(channel(core!, deviceKey(folder), "test"), "test");
  expect(c.welcome).toMatchObject({ local: false, device: { name: "laptop" } });
  c.close();
  const listed: string[] = [];
  expect(await coresCommand([], quiet(listed, folder))).toBe(0);
  expect(listed[0]).toStartWith("home   ws://127.0.0.1:");
  expect(await coresCommand(["forget", "home"], quiet(listed, folder))).toBe(0);
  expect(listed.at(-1)).toBe("forgot home, and it forgot this device.");
  expect(knownCores(folder)).toEqual([]);
  expect(((await owner.request({ type: "list_devices" })) as unknown as { devices: unknown[] }).devices).toEqual([]);
  rememberCore(folder, { name: "gone", key: "ab".repeat(32), addresses: ["ws://127.0.0.1:9/"], added: 1 });
  expect(await coresCommand(["forget", "gone"], quiet(listed, folder))).toBe(0);
  expect(listed.at(-1)).toBe("forgot gone. It could not be reached, so it may still list this device.");
  expect(knownCores(folder)).toEqual([]);
  expect(await pairCommand(["wisp1:AAAA"], quiet(listed, folder))).toBe(1);
  expect(listed.at(-1)).toBe("err: wisp: could not pair: this is not a wisp ticket: it should start with wisp1:");
});

test("without a ticket the device shows the core's code and waits, and the owner approves it from the core's machine", async () => {
  const { owner, address, folder, lines } = await setup();
  const pairing = pairCommand([address, "--name", "phone", "--as", "home"], quiet(lines, folder));
  let waiting: PendingDevice | undefined;
  await until(() => {
    waiting = owner.statuses.flatMap((s) => (s.type === "devices" ? s.pending : [])).at(-1);
    return !!waiting && lines.length >= 2;
  });
  expect(waiting!.code).toMatch(/^\d{8}$/);
  expect(lines[1]).toBe(`code ${waiting!.code.slice(0, 4)} ${waiting!.code.slice(4)}`);
  await owner.request({ type: "approve_device", pending: waiting!.pending, name: "phone" } as never);
  expect(await pairing).toBe(0);
  expect(lines.at(-2)).toBe(
    `ask: Did home show ${waiting!.code.slice(0, 4)} ${waiting!.code.slice(4)}, and did you approve it there? [y/n]`,
  );
  expect(lines.at(-1)).toBe('paired as "phone" with home. Open it with wisp ui --core home');
  await until(() => owner.statuses.some((s) => s.type === "device_paired" && s.device.name === "phone"));
});

test("a core with another key than the one pinned is refused, with both causes said, and dialled again only slowly", async () => {
  const { owner, folder } = await setup();
  await ticketPaired(owner, folder);
  const core = knownCores(folder)[0]!;
  rememberCore(folder, { ...core, key: "ab".repeat(32) }, true);
  const error = await connect(channel(knownCores(folder)[0]!, deviceKey(folder), "test"), "test").catch(
    (e: Error) => e,
  );
  expect(error).toBeInstanceOf(KeyMismatch);
  expect((error as Error).message).toContain(
    "Either the core was reinstalled and made a new key, or someone between here and there is posing as it.",
  );
  expect((error as Error).message).toContain(
    "wisp will not connect. If you reinstalled the core yourself, run wisp cores forget home, then pair again.",
  );
  const { state } = remoteState(folder);
  await until(() => state.connection.state === "refused");
  expect(state.connection.reason).toContain("posing as it");
  expect(state.notice?.text).toBe("home has another key: someone may be posing as it");
});

test("a computer that removes this device is shown as removed, dialled again only slowly, and forgotten from the client", async () => {
  const { owner, folder } = await setup();
  await ticketPaired(owner, folder);
  const { state } = remoteState(folder);
  state.core = "home";
  await until(() => state.connection.state === "connected");
  const { devices } = (await owner.request({ type: "list_devices" } as never)) as unknown as { devices: Device[] };
  await owner.request({ type: "revoke_device", device: devices[0]!.id } as never);
  await until(() => state.connection.state === "removed", 6000);
  expect(state.connection.reason).toBe("home removed this device");
  expect(state.connection.retryAt! - Date.now()).toBeGreaterThan(50_000);
  expect([state.notice?.text, state.notice?.detail]).toEqual(["home removed this device", "f - forget"]);
  const s = frame(state).grid.rows().join("\n");
  expect(s).toMatch(/home removed this device *\n/);
  expect(s).toContain("f - forget and join another");
  expect(forgetHere(state, ["forgetCore"])).toBe(true);
  const error = await connect(channel(knownCores(folder)[0]!, deviceKey(folder), "test"), "test").catch(
    (e: Error) => e,
  );
  expect(error).toBeInstanceOf(Unpaired);
  const dropped: string[] = [];
  expect(
    await forgetPairing(
      state,
      "home",
      () => {},
      (key) => {
        dropped.push(key);
        return true;
      },
      folder,
    ),
  ).toBe(true);
  expect([dropped, knownCores(folder), state.notice?.text]).toEqual([[""], [], "forgot home"]);
});

test("a channel cut mid-session reconnects with backoff and resumes after the last event seen", async () => {
  const { owner, folder, address } = await setup();
  await ticketPaired(owner, folder);
  const proxy = await tcpProxy(Number(address.split(":").at(-1)));
  stops.push(proxy.stop);
  rememberCore(folder, { ...knownCores(folder)[0]!, addresses: [`ws://127.0.0.1:${proxy.port}/`] });
  const { session } = await owner.request({ type: "create_session", cwd: dir.path });
  await owner.request({ type: "attach", session: session.id, from: 0 });
  await owner.request({ type: "prompt", session: session.id, text: "hello" });
  await owner.waitFor((u) => u.type === "event" && u.event.type === "turn_ended");
  const { state, link } = remoteState(folder);
  await until(() => state.connection.state === "connected");
  await link.run({ kind: "open", session: session.id });
  const turns = (s: State) => s.views.get(session.id)?.transcript.turns.length ?? 0;
  await until(() => turns(state) === 1);
  const bar = () => frame(state).grid.rows().at(-1)!.trimEnd();
  expect(bar()).toEndWith("on home");
  proxy.cut();
  await until(() => state.connection.state === "lost");
  expect(bar()).toMatch(/home lost, retrying( in \d+s)?$/);
  await owner.request({ type: "prompt", session: session.id, text: "hello" });
  await until(() => state.connection.state === "connected", 6000);
  await until(() => turns(state) === 2 && !!state.views.get(session.id)!.transcript.turns[1]!.ended);
  const prompts = state.views.get(session.id)!.transcript.turns.map((t) => t.prompt);
  expect(prompts).toEqual(["hello", "hello"]);
});

test("a device that may not approve sees no list of devices, with no error. An approver manages devices from afar", async () => {
  const { owner, folder } = await setup();
  await ticketPaired(owner, folder, "phone", false);
  const { state, link } = remoteState(folder);
  await until(() => state.connection.state === "connected");
  state.devicesView = { top: 0 };
  await link.run({ kind: "device", request: { type: "list_devices" } });
  expect([state.devicesView.unmanaged, state.devicesView.error]).toEqual([true, undefined]);
  const { devices } = (await owner.request({ type: "list_devices" } as never)) as unknown as { devices: Device[] };
  await owner.request({ type: "set_device", device: devices[0]!.id, approver: true } as never);
  await link.run({ kind: "device", request: { type: "list_devices" } });
  expect(state.devicesView.error).toBeUndefined();
  expect(state.devicesView.devices!.map((d) => d.name)).toEqual(["phone"]);
  await link.run({ kind: "device", request: { type: "create_ticket" } });
  expect(state.devicesView.ticket?.text).toStartWith("wisp1:");
  const second: string[] = [];
  expect(
    await pairCommand(
      [state.devicesView.ticket!.text, "--name", "tablet", "--as", "other"],
      quiet(second, join(dir.path, "client2")),
    ),
  ).toBe(0);
  await until(() => state.notice?.text === "tablet is paired with a ticket");
  expect(state.devicesView.ticket).toBeUndefined();
});

test("with remote access off the devices screen says so and points at the switch, without an error", async () => {
  dir = tempDir();
  fake = await startFake(join(dir.path, "core"), { remoteLayer: remoteLayer() });
  const state = initialState(testSettings(), { width: 100, height: 30 }, dir.path, dir.path);
  const link = startLink(state, { connect: () => connect(fake!.socket, "test ui"), changed: () => {} });
  stops.push(() => link.stop());
  await until(() => state.connection.state === "connected");
  state.devicesView = { top: 0 };
  await link.run({ kind: "device", request: { type: "list_devices" } });
  expect(state.devicesView.error).toBeUndefined();
  const text = frame(state).grid.text();
  expect(text).toContain("remote access is off   /settings - turn it on");
  await link.run({ kind: "device", request: { type: "create_ticket" } });
  expect(state.devicesView.ticket).toBeUndefined();
});

test("a dead first address costs a stagger, not a handshake timeout, and a late winner is closed", async () => {
  const { owner, address, folder } = await setup();
  await ticketPaired(owner, folder);
  const silent = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
  stops.push(() => silent.stop(true));
  const core = knownCores(folder).find((c) => c.name === "home")!;
  const started = Date.now();
  const c = await connect(
    channel(
      { ...core, addresses: [`ws://127.0.0.1:${silent.port}/`, ...core.addresses] },
      deviceKey(folder),
      "test ui",
      100,
    ),
    "test ui",
  );
  stops.push(() => c.close());
  expect(Date.now() - started).toBeLessThan(1500);
  expect(address).toContain("127.0.0.1");

  const closed: number[] = [];
  const won = await firstOpen(
    [1, 2, 3].map(String),
    (u) => Bun.sleep({ 1: 60, 2: 30, 3: 5 }[u]!).then(() => Number(u)),
    (n) => closed.push(n),
    () => false,
    10,
  );
  expect(won).toEqual({ url: "3", opened: 3 });
  await Bun.sleep(80);
  expect(closed.sort()).toEqual([1, 2]);
});

test("pairing by code stores nothing when the person says the codes differed, or when no code was shown", async () => {
  const { owner, address, folder, lines } = await setup();
  const pairing = pairCommand([address, "--name", "phone", "--as", "home"], quiet(lines, folder, "n"));
  let waiting: PendingDevice | undefined;
  await until(() => {
    waiting = owner.statuses.flatMap((s) => (s.type === "devices" ? s.pending : [])).at(-1);
    return !!waiting;
  });
  await owner.request({ type: "approve_device", pending: waiting!.pending, name: "phone" } as never);
  expect(await pairing).toBe(1);
  expect(lines.at(-1)).toBe(`err: wisp: could not pair: ${DIFFERED}`);
  expect(knownCores(folder)).toEqual([]);
  await until(() =>
    owner.statuses.some((s) => s.type === "devices" && s.devices.length === 0 && s.pending.length === 0),
  );
  expect(((await owner.request({ type: "list_devices" })) as unknown as { devices: unknown[] }).devices).toEqual([]);

  await ticketPaired(owner, folder);
  forgetCore(folder, "home");
  const again: string[] = [];
  expect(await pairCommand([address, "--name", "phone", "--as", "home"], quiet(again, folder))).toBe(1);
  expect(again.at(-1)).toStartWith("err: wisp: could not pair: ");
  expect(again.some((l) => l.startsWith("ask:"))).toBe(false);
  expect(knownCores(folder)).toEqual([]);
});

test("the bar says why a core elsewhere is out of reach when the relay said so", () => {
  dir = tempDir();
  const state = initialState(testSettings(), { width: 120, height: 30 }, "/elsewhere", "/elsewhere");
  state.core = "home";
  state.now = 1000;
  state.connection = { state: "lost", retryAt: 4000, reason: "it is offline or not connected to this relay" };
  expect(frame(state).grid.rows().at(-1)!.trimEnd()).toEndWith(
    "home lost: it is offline or not connected to this relay, retrying in 3s",
  );
});
