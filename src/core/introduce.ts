import type { CoreMessage, IntroducedCore } from "../protocol.ts";
import { relayUrlProblem } from "../wire/relay.ts";
import { printable } from "../wire/text.ts";
import type { Pairing } from "./pairing.ts";
import type { Peer } from "./peer.ts";
import { WispError } from "./session.ts";

/**
 * `holdMs`: how long an introduction waits for a device that is not connected. `held`: how many
 * devices may have one waiting at once, a new one past this drops the oldest.
 */
export type IntroLimits = { holdMs: number; held: number };
export const INTRO_LIMITS: IntroLimits = { holdMs: 10 * 60_000, held: 32 };
export const MAX_INTRODUCED = 8;
const MAX_ADDRESSES = 4;
const MAX_NAME = 40;

/** The cores of an `introduce` request, checked field by field, or a `bad_request`. Unknown fields are dropped. */
export function checkIntroduced(cores: unknown): IntroducedCore[] {
  const bad = (why: string) => new WispError("bad_request", `introduce: ${why}`);
  if (!Array.isArray(cores) || cores.length === 0) throw bad("cores should list at least one core");
  if (cores.length > MAX_INTRODUCED) throw bad(`at most ${MAX_INTRODUCED} cores at once`);
  return cores.map((c: Partial<Record<keyof IntroducedCore, unknown>> | null) => {
    if (typeof c !== "object" || c === null) throw bad("each core is an object");
    const { name, key, addresses, relay } = c;
    if (typeof name !== "string" || !name.trim() || [...name].length > MAX_NAME || printable(name, 1000) !== name)
      throw bad(`a core's name is 1 to ${MAX_NAME} printable characters`);
    if (typeof key !== "string" || !/^[0-9a-f]{64}$/.test(key)) throw bad("a core's key is 64 lowercase hex characters");
    const out: IntroducedCore = { name, key };
    if (addresses !== undefined) {
      if (!Array.isArray(addresses) || addresses.length > MAX_ADDRESSES || !addresses.every(addressOk))
        throw bad(`a core's addresses are at most ${MAX_ADDRESSES} ws:// or wss:// addresses, as a ticket gives`);
      out.addresses = addresses as string[];
    }
    if (relay !== undefined) {
      if (relayUrlProblem(relay)) throw bad("a core's relay is a wss:// address with only a host");
      out.relay = relay as string;
    }
    return out;
  });
}

/** An address as a ticket carries one: a ws:// or wss:// URL, at most 255 bytes, nothing hidden in it. */
function addressOk(a: unknown): boolean {
  if (typeof a !== "string" || new TextEncoder().encode(a).length > 255 || printable(a, 1000) !== a) return false;
  try {
    const url = new URL(a);
    return (url.protocol === "ws:" || url.protocol === "wss:") && !url.username && !url.password && !url.hash;
  } catch {
    return false;
  }
}

/**
 * Introductions on their way to a device: sent at once to its live connections, else the newest
 * held in memory until it connects or `holdMs` passes. Never written to disk.
 */
export class Introductions {
  private readonly held = new Map<string, { message: CoreMessage; timer: ReturnType<typeof setTimeout> }>();

  constructor(
    private readonly pairing: () => Pairing | undefined,
    private readonly live: () => Iterable<Peer>,
    private readonly note: (line: string) => void,
    private readonly limits: IntroLimits = INTRO_LIMITS,
  ) {}

  /** The `introduce` request. Only the core's machine and approver devices may send it. */
  introduce(peer: Peer, device: unknown, cores: unknown): { type: "introduction"; delivered: boolean } {
    const pairing = this.pairing();
    if (!pairing?.mayApprove(peer)) throw new WispError("forbidden", "only an approver or the core's machine may introduce cores");
    const target = typeof device === "string" ? pairing.store.byId(device) : undefined;
    if (!target) throw new WispError("bad_request", `introduce: no device ${printable(device)}`);
    const checked = checkIntroduced(cores);
    const by = peer.device ? printable(peer.device.name, MAX_NAME) : "this machine";
    const message: CoreMessage = { type: "introduced", by, cores: checked };
    const named = checked.map((c) => `"${printable(c.name, MAX_NAME)}"`).join(", ");
    const to = [...this.live()].filter((p) => !p.dead && p.greeted && p.device?.id === target.id);
    this.drop(target.id);
    if (to.length) for (const p of to) p.send(message);
    else this.hold(target.id, message);
    this.note(`${peer.device ? `device ${printable(peer.device.id)} ${by}` : by} introduced ${named} to device ${target.id} "${printable(target.name)}"${to.length ? "" : ", held until it connects"}`);
    return { type: "introduction", delivered: to.length > 0 };
  }

  /** A device was welcomed: what waits for it goes now. */
  welcomed(peer: Peer) {
    const id = peer.device?.id;
    const waiting = id ? this.held.get(id) : undefined;
    if (!id || !waiting) return;
    this.drop(id);
    // Only if it is still paired: a revoked device's introduction is simply dropped.
    if (this.pairing()?.store.byId(id)) peer.send(waiting.message);
  }

  /** How many devices have an introduction waiting. */
  get size(): number {
    return this.held.size;
  }

  stop() {
    for (const id of [...this.held.keys()]) this.drop(id);
  }

  private hold(id: string, message: CoreMessage) {
    if (this.held.size >= this.limits.held) this.drop(this.held.keys().next().value!);
    const timer = setTimeout(() => this.held.delete(id), this.limits.holdMs);
    (timer as { unref?(): void }).unref?.();
    this.held.set(id, { message, timer });
  }

  private drop(id: string) {
    const h = this.held.get(id);
    if (!h) return;
    clearTimeout(h.timer);
    this.held.delete(id);
  }
}
