import type { CoreMessage } from "../protocol.ts";
import { checkIntroduction, MAX_INTRODUCED_NAME } from "../wire/introduction.ts";
import { printable } from "../wire/text.ts";
import type { Pairing } from "./pairing.ts";
import type { Peer } from "./peer.ts";
import { WispError } from "./session.ts";

/** `held`: devices with one waiting at once, the oldest dropped past it. `spacingMs`: least time between two. */
export type IntroLimits = { holdMs: number; held: number; spacingMs: number };
export const INTRO_LIMITS: IntroLimits = { holdMs: 10 * 60_000, held: 32, spacingMs: 5000 };
/** Introductions on their way to a device: the newest is held in memory only, until it connects. */
export class Introductions {
  private readonly held = new Map<string, { message: CoreMessage; timer: ReturnType<typeof setTimeout> }>();
  private readonly last = new Map<string, number>();

  constructor(
    private readonly pairing: () => Pairing | undefined,
    private readonly live: () => Iterable<Peer>,
    private readonly note: (line: string) => void,
    private readonly limits: IntroLimits = INTRO_LIMITS,
  ) {}

  introduce(peer: Peer, device: unknown, cores: unknown): { type: "introduction"; delivered: boolean } {
    const pairing = this.pairing();
    if (!pairing?.mayApprove(peer)) {
      throw new WispError("forbidden", "only an approver or the core's machine may introduce cores");
    }
    const target = typeof device === "string" ? pairing.store.byId(device) : undefined;
    if (!target) throw new WispError("bad_request", `introduce: no device ${printable(device)}`);
    const checked = checkIntroduction(cores);
    if ("problem" in checked) throw new WispError("bad_request", `introduce: ${checked.problem}`);
    const now = Date.now();
    for (const [id, at] of this.last) {
      if (now - at >= this.limits.spacingMs) this.last.delete(id);
    }
    if (this.last.has(target.id)) {
      throw new WispError(
        "bad_request",
        "introduce: this device was just introduced to other cores, wait a few seconds",
      );
    }
    this.last.set(target.id, now);
    const by = peer.device ? printable(peer.device.name, MAX_INTRODUCED_NAME) : "this machine";
    const message: CoreMessage = { type: "introduced", by, cores: checked.cores };
    const named = checked.cores.map((c) => `"${printable(c.name, MAX_INTRODUCED_NAME)}"`).join(", ");
    const to = [...this.live()].filter((p) => !p.dead && p.greeted && p.device?.id === target.id);
    this.drop(target.id);
    if (to.length) {
      for (const p of to) p.send(message);
    } else {
      this.hold(target.id, message);
    }
    const from = peer.device ? `device ${printable(peer.device.id)} ${by}` : by;
    const held = to.length ? "" : ", held until it connects";
    this.note(`${from} introduced ${named} to device ${target.id} "${printable(target.name)}"${held}`);
    return { type: "introduction", delivered: to.length > 0 };
  }

  welcomed(peer: Peer) {
    const id = peer.device?.id;
    const waiting = id ? this.held.get(id) : undefined;
    if (!id || !waiting) return;
    this.drop(id);
    // Only if it is still paired: a revoked device's introduction is simply dropped.
    if (this.pairing()?.store.byId(id)) peer.send(waiting.message);
  }

  forget(id: string) {
    this.drop(id);
    this.last.delete(id);
  }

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
