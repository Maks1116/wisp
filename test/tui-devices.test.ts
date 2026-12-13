import { decodeTicket } from "../src/wire/pairing.ts";
import { ticketFromHash } from "../src/web/place.ts";
import { expect, test } from "bun:test";
import { devicePaired, devicesArrived } from "../src/tui/devices.ts";
import type { Device, PendingDevice } from "../src/protocol.ts";
import { encodeTicket } from "../src/wire/pairing.ts";
import { linesMatrix } from "../src/tui/views/qr.ts";
import { decode } from "./support/qr-decode.ts";
import { press, send, sessionState, typeText, fakeBackend } from "./support/tui-pickers.ts";
import { shot } from "./support/tui.ts";

const MIN = 60_000;
/** Made-up devices and a made-up waiting one, around the test clock. */
function screen(width = 110, height = 30) {
  const state = sessionState(width, height);
  const { backend } = fakeBackend(state);
  const now = state.now;
  const devices: Device[] = [
    { id: "a1b2c3", key: "11".repeat(32), name: "laptop", added: now - 3 * 86_400_000, lastSeen: now - 5 * MIN, approver: true, connected: false },
    { id: "d4e5f6", key: "22".repeat(32), name: "phone", added: now - 2 * 3_600_000, approver: false, connected: true },
  ];
  const pending: PendingDevice[] = [{ pending: "p1", device: "0f0f0f", key: "33".repeat(32), name: "tablet", code: "48291357", address: "192.168.1.31", at: now - MIN, expiresAt: now + 4 * MIN + 7000 }];
  return { state, backend, devices, pending };
}

test("the devices screen: paired devices with when and whether they approve, the ticket row, and those waiting with their code", async () => {
  const { state, backend, devices, pending } = screen();
  const opened = await send(state, backend, press("enter"));
  expect(opened).toEqual([]);
  await typeText(state, backend, "/devices");
  expect(await send(state, backend, press("enter"))).toContainEqual({ kind: "device", request: { type: "list_devices" } });
  expect(shot(state).text).toContain(" Devices\n   loading");
  devicesArrived(state, devices, pending);
  const s = shot(state);
  expect(s.text).toMatchSnapshot();
  expect(state.devicesView!.selected).toBe("pending.p1");
  expect(s.grid.roleOf("code 4829 1357")).toBe("onAccent/accent");
  state.devicesView!.selected = "device.a1b2c3";
  const laptop = shot(state).text;
  expect(laptop).toContain("laptop            added 2027-01-12   seen 5 min ago   approver   everything\n");
  expect(laptop.split("\n").at(-1)).toBe(" r - rename   a - stop approving   w - let be a worker   e - own machine only   d - revoke   escape - back");
});

test("approving asks for the name, rejecting is one key, renaming is in place, revoking asks first", async () => {
  const { state, backend, devices, pending } = screen();
  await send(state, backend, press(",", { alt: true }));
  state.settingsView = undefined;
  state.devicesView = { top: 0 };
  devicesArrived(state, devices, pending);
  expect(await send(state, backend, press("enter"))).toEqual([]);
  expect(shot(state).text).toContain("tablet            code 4829 1357   enter - approve   escape - drop");
  for (let i = 0; i < 6; i++) await send(state, backend, press("backspace"));
  await typeText(state, backend, "ipad");
  expect(await send(state, backend, press("enter"))).toEqual([{ kind: "device", request: { type: "approve_device", pending: "p1", name: "ipad" } }]);
  expect(await send(state, backend, press("x"))).toEqual([{ kind: "device", request: { type: "reject_device", pending: "p1" } }]);
  state.devicesView!.selected = "device.d4e5f6";
  expect(await send(state, backend, press("a"))).toEqual([{ kind: "device", request: { type: "set_device", device: "d4e5f6", approver: true } }]);
  await send(state, backend, press("r"));
  await typeText(state, backend, "2");
  expect(await send(state, backend, press("enter"))).toEqual([{ kind: "device", request: { type: "set_device", device: "d4e5f6", name: "phone2" } }]);
  await send(state, backend, press("d"));
  expect(shot(state).text).toContain("revoke phone? it is cut off at once   y/n");
  expect(await send(state, backend, press("n"))).toEqual([]);
  await send(state, backend, press("d"));
  expect(await send(state, backend, press("y"))).toEqual([{ kind: "device", request: { type: "revoke_device", device: "d4e5f6" } }]);
  expect(await send(state, backend, press("t"))).toEqual([{ kind: "device", request: { type: "create_ticket" } }]);
});

test("the ticket screen: a QR code that scans to the ticket, the ticket to copy, and its time running out", async () => {
  const { state, backend, devices, pending } = screen(110, 40);
  state.devicesView = { top: 0 };
  devicesArrived(state, devices, pending);
  const text = encodeTicket({ id: new Uint8Array(8).fill(1), secret: new Uint8Array(16).fill(2), coreKey: new Uint8Array(32).fill(3), addresses: ["ws://192.168.1.20:7420/"] });
  state.devicesView!.ticket = { text, expiresAt: state.now + 5 * MIN };
  const s = shot(state);
  expect(s.text).toMatchSnapshot();
  const rows = s.grid.rows();
  const first = rows.findIndex((r) => r.includes("▀"));
  const x = rows[first]!.indexOf("▀");
  const lines = Array.from({ length: 25 }, (_, y) =>
    Array.from({ length: 49 }, (_, c) => ({ text: "▀", style: { fg: s.grid.fg[(first + y) * 110 + x + c]!, bg: s.grid.bg[(first + y) * 110 + x + c]! } })),
  );
  expect(decode(linesMatrix(lines)).text).toBe(text);
  expect(s.text).toContain("expires in 5:00");
  state.now += 5 * MIN;
  expect(shot(state).text).toContain("expired: make a new one");
  expect(await send(state, backend, press("enter"))).toEqual([{ kind: "copy", text }]);
  devicePaired(state, { type: "device_paired", device: { ...devices[1]!, name: "tablet" }, how: "ticket" });
  expect(state.devicesView!.ticket).toBeUndefined();
});

test("a pairing is said on whatever screen is open", () => {
  const { state, devices } = screen();
  devicePaired(state, { type: "device_paired", device: devices[1]!, how: "code" });
  const s = shot(state);
  expect(s.line(29)).toContain("phone is paired by its code");
  expect(s.grid.roleOf("phone is paired")).toBe("success");
});

test("with a relay the QR code is a link a phone's camera opens, and the text below stays the ticket for wisp pair", async () => {
  const { state, backend, devices, pending } = screen(110, 44);
  state.devicesView = { top: 0 };
  devicesArrived(state, devices, pending);
  const key = new Uint8Array(32).fill(3);
  const relayed = `wss://relay.example.org/c/${"03".repeat(32)}`;
  const text = encodeTicket({ id: new Uint8Array(8).fill(1), secret: new Uint8Array(16).fill(2), coreKey: key, addresses: ["ws://192.168.1.20:7420/", "ws://10.0.0.5:7420/", relayed] });
  state.devicesView!.ticket = { text, expiresAt: state.now + 5 * MIN };
  const s = shot(state);
  const rows = s.grid.rows();
  const first = rows.findIndex((r) => r.includes("▀"));
  const height = rows.filter((r) => r.includes("▀")).length;
  const x = rows[first]!.indexOf("▀");
  const width = rows[first]!.lastIndexOf("▀") - x + 1;
  const lines = Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_, c) => ({ text: "▀", style: { fg: s.grid.fg[(first + y) * 110 + x + c]!, bg: s.grid.bg[(first + y) * 110 + x + c]! } })));
  const link = decode(linesMatrix(lines)).text;
  expect(link).toStartWith("https://relay.example.org/#wisp1:");
  expect(decodeTicket(ticketFromHash(new URL(link).hash)!)!.addresses).toEqual([relayed]);
  expect([width, height]).toEqual([61, 31]);
  expect(s.text).toContain("A phone's camera opens this at relay.example.org and pairs the phone.");
  expect(s.text).toContain("For wisp pair on another machine:\n   wisp1:");
  expect(rows.findIndex((r) => r.includes("expires in"))).toBeLessThan(44);
  expect(await send(state, backend, press("enter"))).toEqual([{ kind: "copy", text }]);
});

/** The relay ticket of the test above, on a screen of `width` by `height`. */
function relayTicket(width: number, height: number) {
  const { state, backend } = screen(width, height);
  const relayed = `wss://relay.example.org/c/${"03".repeat(32)}`;
  const text = encodeTicket({ id: new Uint8Array(8).fill(1), secret: new Uint8Array(16).fill(2), coreKey: new Uint8Array(32).fill(3), addresses: ["ws://192.168.1.20:7420/", "ws://10.0.0.5:7420/", relayed] });
  state.devicesView = { top: 0, ticket: { text, expiresAt: state.now + 5 * MIN } };
  return { state, backend };
}

test("the relay ticket screen fits in 39 rows at 80 columns, and says when it scrolls", async () => {
  const fits = (h: number) => {
    const t = shot(relayTicket(80, h).state).text;
    return t.includes("expires in") && !t.includes("more below");
  };
  const smallest = Array.from({ length: 40 }, (_, i) => 20 + i).find(fits);
  expect(smallest).toBe(39);
  expect(shot(relayTicket(80, 39).state).text).toMatchSnapshot();
  const { state, backend } = relayTicket(80, 30);
  expect(shot(state).text.split("\n").at(-1)).toBe(" enter - copy ticket   up/down - scroll   escape - back            ↓ more below");
  await send(state, backend, press("down"));
  expect(shot(state).text.split("\n").at(-1)).toEndWith("↑↓ more");
  for (let i = 0; i < 20; i++) await send(state, backend, press("down"));
  expect(shot(state).text.split("\n").at(-1)).toEndWith("↑ more above");
  expect(shot(state).text).toContain("For wisp pair on another machine:\n   wisp1:");
});

test("at the core's machine a device's worker flag and reach show and toggle, and the worker ticket row asks who it is for", async () => {
  const { state, backend, devices, pending } = screen();
  state.local = true;
  state.devicesView = { top: 0 };
  devicesArrived(state, [{ ...devices[1]!, worker: true }], pending);
  state.devicesView!.selected = "device.d4e5f6";
  const s = shot(state).text;
  expect(s).toContain("phone             added 2 h ago   connected now   worker   everything\n");
  expect(s.split("\n").at(-1)).toBe(" r - rename   a - let approve   w - stop working   e - own machine only   d - revoke   escape - back");
  expect(await send(state, backend, press("w"))).toEqual([{ kind: "device", request: { type: "set_device", device: "d4e5f6", worker: false } }]);
  expect(await send(state, backend, press("e"))).toEqual([{ kind: "device", request: { type: "set_device", device: "d4e5f6", reach: "own" } }]);
  devicesArrived(state, [{ ...devices[1]!, worker: true, reach: "own" }], pending);
  expect(shot(state).text).toContain("connected now   worker   its own machine only\n");
  expect(await send(state, backend, press("a"))).toEqual([]);
  expect(state.notice?.text).toBe("phone may use its own machine only, so it cannot approve others: let it use everything first");
  devicesArrived(state, [{ ...devices[1]!, approver: true }], pending);
  expect(await send(state, backend, press("e"))).toEqual([]);
  expect(state.notice?.text).toBe("phone approves other devices, so it keeps everything: stop it approving first");
  state.devicesView!.selected = "workerTicket";
  expect(await send(state, backend, press("enter"))).toEqual([]);
  expect(state.panel?.rows?.map((r) => `${r.label}: ${r.description}`)).toEqual(["Someone else: they work on their own machine only", "My own computer: it can use everything here"]);
  expect(await send(state, backend, press("down"))).toEqual([]);
  expect(await send(state, backend, press("enter"))).toEqual([{ kind: "device", request: { type: "list_devices" } }, { kind: "device", request: { type: "create_ticket", worker: true, reach: "all" } }]);
  state.local = false;
  state.devicesView!.selected = "device.d4e5f6";
  expect(await send(state, backend, press("w"))).toEqual([]);
  expect(shot(state).text).not.toContain("make a worker ticket");
});
