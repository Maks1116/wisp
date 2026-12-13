import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import dbus from "dbus-next";
import { connect } from "../src/client/connection.ts";
import { trayLink } from "../src/tray/link.ts";
import { linuxTray } from "../src/tray/linux.ts";
import { type FakeCore, startFake, tempDir } from "./support/harness.ts";
import { privateBus } from "./support/private-bus.ts";

const bus = await privateBus();
let dir: ReturnType<typeof tempDir> | undefined;
let fake: FakeCore | undefined;
const stops: (() => unknown)[] = [];
afterEach(async () => {
  for (const s of stops.splice(0).reverse()) await s();
  await fake?.core.stop();
  dir?.[Symbol.dispose]();
});

async function until(check: () => boolean | Promise<boolean>, ms = 6000) {
  for (const end = Date.now() + ms; !(await check()); await Bun.sleep(10))
    if (Date.now() > end) throw new Error("timed out");
}

/** A StatusNotifierWatcher played by the test: it only records who registers. */
async function fakeWatcher(address: string) {
  const registered: string[] = [];
  const conn = dbus.sessionBus({ busAddress: address });
  class Watcher extends dbus.interface.Interface {
    RegisterStatusNotifierItem(service: string) {
      registered.push(service);
    }
  }
  Watcher.configureMembers({ methods: { RegisterStatusNotifierItem: { inSignature: "s" } } });
  conn.export("/StatusNotifierWatcher", new Watcher("org.kde.StatusNotifierWatcher"));
  await conn.requestName("org.kde.StatusNotifierWatcher", 0);
  stops.push(() => conn.disconnect());
  return { conn, registered };
}

type Node = [number, Record<string, { value: unknown }>, { value: Node }[]];
const flat = (n: Node): { id: number; label: string; toggle?: unknown }[] =>
  n[2].flatMap((c) => [
    { id: c.value[0], label: String(c.value[1].label?.value ?? ""), toggle: c.value[1]["toggle-state"]?.value },
    ...flat(c.value),
  ]);

test.skipIf(!bus)(
  "on a private bus the tray registers its item, shows the core's sessions, and its rows reach the core",
  async () => {
    stops.push(() => bus!.stop());
    dir = tempDir();
    fake = await startFake(join(dir.path, "core"));
    const watcher = await fakeWatcher(bus!.address);
    const conn = await connect(fake.socket, "wisp tray");
    const opened: (string | undefined)[] = [];
    let link: ReturnType<typeof trayLink> | undefined;
    const view = await linuxTray(bus!.address, (id) => void link?.click(id));
    stops.push(() => view.stop());
    link = trayLink(conn, view, { open: (s) => opened.push(s), url: () => {}, said: () => {} }, async () => false);
    await link.ready;
    const name = watcher.registered[0]!;
    expect(name).toBe(`org.kde.StatusNotifierItem-${process.pid}-1`);

    const item = await watcher.conn.getProxyObject(name, "/StatusNotifierItem");
    const props = item.getInterface("org.freedesktop.DBus.Properties");
    const get = async (p: string) => (await props.Get!("org.kde.StatusNotifierItem", p)).value;
    expect(await get("Status")).toBe("Active");
    expect((await get("ToolTip"))[3]).toBe("wisp: 0 sessions");
    expect((await get("IconPixmap")).map((p: [number, number, Buffer]) => [p[0], p[2].length])).toContainEqual([
      22,
      22 * 22 * 4,
    ]);
    expect(await get("Menu")).toBe("/MenuBar");

    const owner = await fake.client();
    await owner.request({ type: "create_session", cwd: dir.path });
    await until(async () => (await get("ToolTip"))[3] === "wisp: 1 session");

    const menu = (await watcher.conn.getProxyObject(name, "/MenuBar")).getInterface("com.canonical.dbusmenu");
    const rows = flat((await menu.GetLayout!(0, -1, []))[1]);
    expect(rows.map((r) => r.label)).toEqual([
      "Open wisp",
      "No other computer",
      "",
      "Quit wisp",
      "Stop wisp and end every session",
    ]);
    await menu.Event!(rows[0]!.id, "clicked", new dbus.Variant("s", ""), 0);
    await until(() => opened.length === 1);
    await item.getInterface("org.kde.StatusNotifierItem").Activate!(0, 0);
    await until(() => opened.length === 2);
    await menu.Event!(rows.at(-1)!.id, "clicked", new dbus.Variant("s", ""), 0);
    await fake.core.stopped;
    fake = undefined;
  },
  30_000,
);
