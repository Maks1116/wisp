import type { KnownCore } from "../client/cores.ts";
import type { Device, IntroducedCore } from "../protocol.ts";
import { fromHex } from "../wire/bytes.ts";
import { relayDeviceUrl } from "../wire/relay.ts";
import { keepCore } from "./identity.ts";
import type { Deps } from "./pairing.ts";
import { notice, type DevicesView, type WebOffer, type WebState } from "./state.ts";

const NOT_APPROVER = "Only the core's machine and devices allowed to approve others see this list.";
const why = (error: unknown) => (error as { code?: string }).code === "forbidden" ? "this device may not approve others there" : (error as Error).message;

/** The devices screen of a core: its list, asked of it now. */
export async function openDevices(d: Deps, core: string) {
  const view: DevicesView = (d.state.devices = { core });
  d.state.screen = "devices";
  d.changed();
  try {
    view.list = ((await d.link.ask({ type: "list_devices" }, core)) as { devices: Device[] }).devices;
  } catch (error) {
    view.error = (error as { code?: string }).code === "forbidden" ? NOT_APPROVER : `could not list the devices: ${(error as Error).message}`;
  }
  d.changed();
}

/** The other cores, each checked: connected, and this device an approver there. */
export async function startIntroducing(d: Deps, id: string) {
  const view = d.state.devices!;
  const device = view.list?.find((x) => x.id === id);
  if (!device) return;
  const intro = (view.introduce = { device, rows: d.state.cores.filter((c) => c.name !== view.core).map((c) => ({ name: c.name, status: "checking", picked: false })) });
  d.changed();
  await Promise.all(
    intro.rows.map(async (row) => {
      if (!d.link.connected(row.name)) row.status = "not connected now";
      else row.status = await d.link.ask({ type: "list_devices" }, row.name).then(() => "ready", why);
      d.changed();
    }),
  );
}

export function pickCore(d: Deps, name: string) {
  const row = d.state.devices?.introduce?.rows.find((r) => r.name === name);
  if (row?.status === "ready") row.picked = !row.picked;
  d.changed();
}

/** How an introduction names a core: as this page dials it. */
export const cardOf = (core: KnownCore): IntroducedCore => ({ name: core.name.slice(0, 40), key: core.key, ...(core.addresses.length ? { addresses: core.addresses.slice(0, 4) } : {}) });

/** Approves the device's key on each core picked, then introduces those that took it. */
export async function introduce(d: Deps) {
  const view = d.state.devices!;
  const intro = view.introduce!;
  intro.sending = true;
  d.changed();
  const taken: IntroducedCore[] = [];
  for (const row of intro.rows.filter((r) => r.picked)) {
    const core = d.state.cores.find((c) => c.name === row.name)!;
    try {
      await d.link.ask({ type: "approve_device", key: intro.device.key, name: intro.device.name, approver: false }, row.name);
      row.outcome = { text: "approved", ok: true };
      taken.push(cardOf(core));
    } catch (error) {
      row.outcome = { text: `not approved: ${(error as Error).message}`, ok: false };
    }
    d.changed();
  }
  if (!taken.length) intro.result = { text: "No core approved it, so nothing was sent.", ok: false };
  else
    try {
      const { delivered } = (await d.link.ask({ type: "introduce", device: intro.device.id, cores: taken }, view.core)) as { delivered: boolean };
      intro.result = delivered
        ? { text: `${intro.device.name} was told just now and asks its person before keeping them.`, ok: true }
        : { text: `${view.core} tells ${intro.device.name} when it next connects, within 10 minutes.`, ok: true };
    } catch (error) {
      intro.result = { text: `Could not tell ${intro.device.name}: ${(error as Error).message}`, ok: false };
    }
  intro.sending = false;
  d.changed();
}

/** An introduction that came: kept in memory only, shown until the person answers. */
export function offered(state: WebState, via: string, by: string, cores: IntroducedCore[]) {
  const standing = (core: IntroducedCore): WebOffer["cores"][number]["standing"] =>
    state.cores.some((c) => c.key === core.key) ? "known" : state.cores.some((c) => c.name === core.name) ? "conflict" : "new";
  state.offers.push({ via, by, cores: cores.map((core) => ({ core, standing: standing(core) })) });
}

/** Yes keeps each new core with its key pinned, as a ticket would, and connects it. No drops it all. */
export async function answerOffer(d: Deps, yes: boolean) {
  const offer = d.state.offers.shift();
  if (offer && yes)
    for (const { core, standing } of offer.cores) {
      if (standing !== "new") continue;
      const addresses = [...(core.addresses ?? []), ...(core.relay ? [relayDeviceUrl(core.relay, fromHex(core.key)!)] : [])];
      d.state.cores = await keepCore(d.store, { name: core.name, key: core.key, addresses, added: Date.now() });
      notice(d.state, `kept ${core.name}, connecting`);
    }
  d.link.connectAll();
  d.changed();
}
