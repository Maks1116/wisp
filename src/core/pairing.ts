import type { CoreMessage, Device, Hello, PendingDevice } from "../protocol.ts";
import { equalBytes, fromHex, toHex } from "../wire/bytes.ts";
import { NONCE, deviceId, pairingCode, pairingCommit } from "../wire/pairing.ts";
import type { DeviceStore, StoredDevice } from "./devices.ts";
import { cleanName, printable } from "../wire/text.ts";
import type { Peer } from "./peer.ts";

/**
 * `pairingMs`: how long a ticket and a waiting device last. `tickets`: live at once, a new one past
 * this cancels the oldest. `pending` and `pendingPerAddress`: devices waiting at once, in all and
 * from one address.
 */
export type PairingLimits = {
  pairingMs: number;
  tickets: number;
  pending: number;
  pendingPerAddress: number;
  /** Digits of the code. Tests only, to make a match findable: the core itself never sets it. */
  codeDigits?: number;
};
export const PAIRING_LIMITS: PairingLimits = { pairingMs: 5 * 60_000, tickets: 4, pending: 8, pendingPerAddress: 2 };

/** A connection that finished the handshake: what the core knows of the other side. `settle` ends its deadline. */
export type ChannelPeer = Peer & { key: Uint8Array; hash: Uint8Array; address: string; settle?(): void };

export type Ticket = { id: Uint8Array; secret: Uint8Array; expiresAt: number; approver: boolean; worker?: boolean; reach?: "all" | "own" };
/** A device pairing by code. Until it reveals its nonce, `code` is empty and it is not listed. */
export type Waiting = PendingDevice & { peer: ChannelPeer; timer: ReturnType<typeof setTimeout>; commit: Uint8Array; nonce: Uint8Array };

export type PairingAround = {
  user: string;
  coreKey: Uint8Array;
  note(line: string): void;
  /** Notes a refusal of a stranger, within the per-address log limit. */
  refused(address: string, line: string): void;
  /** Where a ticket says the core can be reached. */
  addresses(): string[];
  /** Live channel peers, approved or waiting. */
  live(): Iterable<ChannelPeer>;
  /** Sends to every local connection. */
  local(message: CoreMessage): void;
  welcome(peer: Peer): void;
  /** A device was revoked or unpaired. */
  forgotten?(id: string): void;
};

/** Who may pair, by ticket, by code or by key. The requests that manage devices are in device-admin.ts. */
export class Pairing {
  tickets: Ticket[] = [];
  readonly waiting = new Map<string, Waiting>();

  constructor(
    readonly store: DeviceStore,
    readonly around: PairingAround,
    readonly limits: PairingLimits = PAIRING_LIMITS,
  ) {}

  /** Whether `peer` may run tools for worker sessions: a device whose stored `worker` flag is set. */
  mayWork(peer: Peer): boolean {
    return peer.device !== undefined && this.store.byId(peer.device.id)?.worker === true;
  }

  /** True once per pairing: the first worker this device offers. Stored, so a restart does not repeat it. */
  firstOffer(peer: Peer): boolean {
    const d = peer.device && this.store.byId(peer.device.id);
    if (!d || d.offered) return false;
    this.store.update(d.id, { offered: true });
    return true;
  }

  /** What `peer` may touch: all on the core's machine and for a device stored without `reach`. */
  reachOf(peer: Peer): "all" | "own" {
    return peer.device ? (this.store.byId(peer.device.id)?.reach ?? "all") : "all";
  }

  /** Whether `peer` may manage devices: always on the core's machine, else by its stored flag. */
  mayApprove(peer: Peer): boolean {
    if (peer.local) return true;
    const d = peer.device && this.store.byId(peer.device.id);
    return d?.approver === true && d.reach !== "own";
  }

  /**
   * A channel peer said hello. A ticket it holds is burnt whatever follows. A known device is
   * welcomed, a valid ticket pairs it at once. Anything else must have committed to a nonce for
   * code pairing, and gets the core's nonce back, within the caps.
   */
  hello(peer: ChannelPeer, hello: Hello) {
    const name = cleanName(hello.pair?.name);
    const ticket = hello.pair?.ticket;
    const known = this.store.byKey(peer.key);
    const redeemed = ticket ? this.redeem(peer, ticket, name) : undefined;
    if (known) {
      this.admit(peer, this.store.update(known.id, { lastSeen: Date.now() })!);
      return this.push();
    }
    if (ticket) {
      if (!redeemed) return this.refuse(peer, "this ticket is not valid: ask for a new one", "a ticket that is not valid");
      this.admit(peer, redeemed);
      return this.paired(redeemed, "ticket");
    }
    if (!hello.pair) return this.refuse(peer, "this device is not paired", "an unknown device that does not offer to pair");
    const commit = typeof hello.pair?.commit === "string" ? fromHex(hello.pair.commit) : undefined;
    if (!commit || commit.length !== 32) return this.refuse(peer, "this device is not paired: use a ticket, or pair by code", "an unknown device without a commitment");
    const fromHere = [...this.waiting.values()].filter((w) => w.address === peer.address).length;
    if (this.waiting.size >= this.limits.pending || fromHere >= this.limits.pendingPerAddress)
      return this.refuse(peer, "too many devices are waiting to pair: try again later", "too many devices waiting");
    const pending = toHex(crypto.getRandomValues(new Uint8Array(6)));
    const at = Date.now();
    const timer = setTimeout(() => this.drop(pending, "the owner did not approve this device in time"), this.limits.pairingMs);
    (timer as { unref?(): void }).unref?.();
    const nonce = crypto.getRandomValues(new Uint8Array(NONCE));
    const entry: Waiting = { pending, device: deviceId(peer.key), key: toHex(peer.key), ...(name ? { name } : {}), code: "", address: peer.address, at, expiresAt: at + this.limits.pairingMs, peer, timer, commit, nonce };
    this.waiting.set(pending, entry);
    peer.send({ type: "pair_nonce", nonce: toHex(nonce) });
  }

  /** The device's reveal: checked against its commitment, then both sides show the code. */
  reveal(peer: ChannelPeer, nonce: unknown) {
    const w = [...this.waiting.values()].find((x) => x.peer === peer && !x.code);
    const theirs = typeof nonce === "string" ? fromHex(nonce) : undefined;
    if (!w || !theirs || theirs.length !== NONCE || !equalBytes(pairingCommit(theirs), w.commit)) {
      if (w) this.forget(w.pending);
      return this.refuse(peer, "the pairing nonce does not match its commitment", "a reveal that does not match");
    }
    w.code = pairingCode(peer.hash, theirs, w.nonce, this.limits.codeDigits);
    peer.settle?.();
    this.around.refused(peer.address, `device ${w.device} from ${printable(peer.address)} waits for approval`);
    peer.send({ type: "pending", code: w.code, expiresAt: w.expiresAt });
    this.push();
  }

  /** Whether `peer` still owes its reveal. */
  revealing(peer: Peer): boolean {
    return [...this.waiting.values()].some((w) => w.peer === peer && !w.code);
  }

  /** A waiting peer went away. */
  gone(peer: Peer) {
    for (const [id, w] of this.waiting) if (w.peer === peer) this.drop(id);
  }

  /** The devices and the waiting, to every connection that may manage them. */
  push() {
    this.toManagers(this.listing());
  }

  listing(): { type: "devices"; devices: Device[]; pending: PendingDevice[] } {
    this.sweep();
    const connected = new Set([...this.around.live()].flatMap((p) => (p.device ? [p.device.id] : [])));
    return {
      type: "devices",
      devices: this.store.list().map(({ offered: _, ...d }) => ({ ...d, reach: d.reach ?? "all", connected: connected.has(d.id) })),
      pending: [...this.waiting.values()].filter((w) => w.code).map(({ peer: _, timer: __, commit: ___, nonce: ____, ...w }) => w),
    };
  }

  /** A ticket's secret, once: burnt whether it matches or not, compared in constant time. */
  private redeem(peer: ChannelPeer, presented: { id: unknown; secret: unknown }, name: string | undefined): StoredDevice | undefined {
    this.sweep();
    const id = typeof presented?.id === "string" ? fromHex(presented.id) : undefined;
    const secret = typeof presented?.secret === "string" ? fromHex(presented.secret) : undefined;
    const ticket = id ? this.tickets.find((t) => equalBytes(t.id, id)) : undefined;
    if (!ticket) return undefined;
    this.tickets = this.tickets.filter((t) => t !== ticket);
    if (!secret || !equalBytes(ticket.secret, secret)) {
      this.around.refused(peer.address, `remote: a ticket was presented with a wrong secret from ${printable(peer.address)}: it is burnt`);
      return undefined;
    }
    if (this.store.byKey(peer.key)) return undefined;
    return this.store.add(peer.key, name ?? `device ${deviceId(peer.key).slice(0, 6)}`, ticket.approver, ticket.worker === true, ticket.reach ?? "all");
  }

  admit(peer: ChannelPeer, device: StoredDevice) {
    peer.device = { id: device.id, name: device.name };
    peer.by = { kind: "user", name: this.around.user, device: peer.device };
    peer.settle?.();
    this.around.welcome(peer);
  }

  paired(device: StoredDevice, how: "ticket" | "code" | "key", connected = how !== "key") {
    this.around.note(`device ${device.id} "${printable(device.name)}" paired by ${how}`);
    const { offered: _, ...shown } = device;
    this.toManagers({ type: "device_paired", device: { ...shown, reach: device.reach ?? "all", connected }, how });
    this.push();
  }

  private toManagers(message: CoreMessage) {
    this.around.local(message);
    for (const p of this.around.live()) if (p.device && p.greeted && this.mayApprove(p)) p.send(message);
  }

  private refuse(peer: ChannelPeer, message: string, logged: string) {
    this.around.refused(peer.address, `remote: refused ${printable(peer.address)}: ${logged}`);
    peer.send({ type: "error", code: "forbidden", message });
    peer.close();
  }

  drop(pending: string, why?: string) {
    const w = this.forget(pending);
    if (!w) return;
    if (why) {
      w.peer.send({ type: "error", code: "forbidden", message: why });
      w.peer.close();
    }
    if (w.code) this.push();
  }

  forget(pending: string): Waiting | undefined {
    const w = this.waiting.get(pending);
    if (!w) return undefined;
    clearTimeout(w.timer);
    this.waiting.delete(pending);
    return w;
  }

  sweep() {
    const now = Date.now();
    this.tickets = this.tickets.filter((t) => t.expiresAt > now);
  }

  stop() {
    for (const id of [...this.waiting.keys()]) this.forget(id);
  }
}
