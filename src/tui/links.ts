import { hostname } from "node:os";
import type { Connection } from "../client/connection.ts";
import type { IntroducedCore } from "../protocol.ts";
import { addCore, LOCAL, nameOf, scoped } from "./cores.ts";
import { startLink, type LinkOptions } from "./link.ts";
import { offerArrived } from "./offer.ts";
import type { Effect, State } from "./state.ts";

/**
 * A paired core elsewhere, dialled beside the first one, under the name it was stored as. `card`:
 * how an introduction names it to another device.
 */
export type OtherCore = { name: string; connect(): Promise<Connection>; card: IntroducedCore };

/**
 * `card`: the first core's, when it is a paired core rather than the local one. `remember`: keeps
 * an introduced core this client agreed to, pinned, and says how to dial it.
 */
export type Extra = { card?: IntroducedCore; remember?(core: IntroducedCore): OtherCore };

type Link = ReturnType<typeof startLink>;

/**
 * One link per core, each dialling on its own, so a core that cannot be reached holds up no
 * other. The first is the local one, or the only core asked for. What the person does goes to
 * the core of the open session.
 */
export function startLinks(state: State, first: LinkOptions, others: OtherCore[] = [], extra: Extra = {}) {
  const links = new Map<string, Link>();
  const cards = new Map<string, IntroducedCore>();
  const changed = first.changed;

  function add(key: string, opts: LinkOptions, card?: IntroducedCore) {
    if (card) cards.set(key, card);
    links.set(key, startLink(scoped(state, key), { ...opts, introduced: (by, cores) => void offered(key, by, cores) }));
  }

  add(LOCAL, first, extra.card);
  for (const other of others) {
    if (state.cores.has(other.name)) continue;
    addCore(state, other.name);
    add(other.name, { connect: other.connect, changed, core: other.name, ...(first.backend ? { backend: first.backend } : {}) }, other.card);
  }

  /** A core's card. The local core's comes from its `core_info`: where it listens, and its relay. */
  async function cardOf(key: string): Promise<IntroducedCore> {
    const known = cards.get(key);
    if (known) return known;
    const { remote } = await links.get(key)!.ask({ type: "core_info" });
    if (!remote?.key || (!remote.listening && !remote.relay)) throw new Error("remote access is off there");
    return {
      name: hostname().slice(0, 40) || "home",
      key: remote.key,
      ...(remote.listening && remote.address ? { addresses: [`ws://${remote.address}/`] } : {}),
      ...(remote.relay ? { relay: remote.relay.url } : {}),
    };
  }

  async function offered(via: string, by: string, cores: IntroducedCore[]) {
    const localKey = extra.card ? undefined : await cardOf(LOCAL).then((c) => c.key, () => undefined);
    offerArrived(state, via, by, cores, { cores: [...cards.entries()].map(([name, c]) => ({ name: name || c.name, key: c.key })), localKey });
    changed();
  }

  /** Whether this client may approve on each other core: connected, and an approver there. */
  async function probe(origin: string) {
    const intro = scoped(state, origin).devicesView?.introduce;
    if (!intro) return;
    await Promise.all(
      intro.rows.map(async (row) => {
        if (state.cores.get(row.key)?.connection.state !== "connected") row.status = "not connected now";
        else
          try {
            await cardOf(row.key);
            await links.get(row.key)!.ask({ type: "list_devices" });
            row.status = "ready";
          } catch (error) {
            const { code, message } = error as { code?: string; message: string };
            row.status = code === "forbidden" ? "this device may not approve others there" : message;
          }
        changed();
      }),
    );
  }

  /** Approves the device on each core picked, then introduces those that took it. */
  async function introduce(origin: string) {
    const intro = scoped(state, origin).devicesView?.introduce;
    if (!intro) return;
    const { device } = intro;
    const taken: { at: number; card: IntroducedCore }[] = [];
    await Promise.all(
      intro.rows.map(async (row, at) => {
        if (!row.picked) return;
        try {
          const card = await cardOf(row.key);
          await links.get(row.key)!.ask({ type: "approve_device", key: device.key, name: device.name, approver: false });
          row.outcome = { text: "approved", ok: true };
          taken.push({ at, card });
        } catch (error) {
          row.outcome = { text: `not approved: ${(error as Error).message}`, ok: false };
        }
        changed();
      }),
    );
    const cores = taken.sort((a, b) => a.at - b.at).map((t) => t.card);
    if (!cores.length) intro.result = { text: "no core approved it, so nothing was sent", ok: false };
    else
      try {
        const { delivered } = await links.get(origin)!.ask({ type: "introduce", device: device.id, cores });
        intro.result = delivered
          ? { text: `${device.name} was told just now and asks its person before keeping them`, ok: true }
          : { text: `${nameOf(state, origin)} tells ${device.name} when it next connects, within 10 minutes`, ok: true };
      } catch (error) {
        intro.result = { text: `could not tell ${device.name}: ${(error as Error).message}`, ok: false };
      }
    intro.sending = false;
    changed();
  }

  function accept() {
    const offer = state.offers?.shift();
    if (!offer || !extra.remember) return;
    for (const { core, standing } of offer.cores) {
      if (standing !== "new" || state.cores.has(core.name)) continue;
      const other = extra.remember(core);
      addCore(state, other.name);
      add(other.name, { connect: other.connect, changed, core: other.name }, other.card);
    }
    changed();
  }

  return {
    run(effect: Effect) {
      if (effect.kind === "probeCores") return probe(state.at);
      if (effect.kind === "introduce") return introduce(state.at);
      if (effect.kind === "acceptOffer") return accept();
      return links.get(state.at)!.run(effect);
    },
    stop: () => links.forEach((l) => l.stop()),
    done: Promise.all([...links.values()].map((l) => l.done)).then(() => {}),
  };
}
