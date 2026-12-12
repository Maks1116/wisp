import type { CoreMessage } from "../protocol.ts";
import { checkIntroduction, MAX_INTRODUCED_NAME } from "../wire/introduction.ts";
import { printable } from "../wire/text.ts";
import type { Pairing } from "./pairing.ts";
import type { Peer } from "./peer.ts";
import { WispError } from "./session.ts";

/**
 * `holdMs`: how long an introduction waits for a device that is not connected. `held`: how many
 * devices may have one waiting at once, a new one past this drops the oldest. `spacingMs`: the
 * least time between two introductions to the same device.
 */
export type IntroLimits = { holdMs: number; held: number; spacingMs: number };
export const INTRO_LIMITS: IntroLimits = { holdMs: 10 * 60_000, held: 32, spacingMs: 5000 };
/**
 * Introductions on their way to a device: sent at once to its live connections, else the newest
 * held in memory until it connects or `holdMs` passes. Never written to disk.
 */
export class Introductions {
  private readonly held = new Map<string, { message: CoreMessage; timer: ReturnType<typeof setTimeout> }>();
  /** When each device was last introduced to, for the spacing. */
  private readonly last = new Map<string, number>();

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
    const checked = checkIntroduction(cores);
    if ("problem" in checked) throw new WispError("bad_request", `introduce: ${checked.problem}`);
    const now = Date.now();
    for (const [id, at] of this.last) if (now - at >= this.limits.spacingMs) this.last.delete(id);
    if (this.last.has(target.id)) throw new WispError("bad_request", "introduce: this device was just introduced to other cores, wait a few seconds");
    this.last.set(target.id, now);
    const by = peer.device ? printable(peer.device.name, MAX_INTRODUCED_NAME) : "this machine";
    const message: CoreMessage = { type: "introduced", by, cores: checked.cores };
    const named = checked.cores.map((c) => `"${printable(c.name, MAX_INTRODUCED_NAME)}"`).join(", ");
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

  /** A device was revoked or unpaired: what waits for it is dropped, a new pairing starts clean. */
  forget(id: string) {
    this.drop(id);
    this.last.delete(id);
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
