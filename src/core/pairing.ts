import type { CoreMessage, Device, Hello, PendingDevice, Request, Result } from "../protocol.ts";
import { equalBytes, fromHex, toHex } from "../wire/bytes.ts";
import { deviceId, encodeTicket } from "../wire/pairing.ts";
import { DeviceStore, type StoredDevice } from "./devices.ts";
import type { Peer } from "./peer.ts";
import { WispError } from "./session.ts";

/**
 * `pairingMs`: how long a ticket and a waiting device last. `tickets`: live at once, a new one past
 * this cancels the oldest. `pending` and `pendingPerAddress`: devices waiting at once, in all and
 * from one address.
 */
export type PairingLimits = { pairingMs: number; tickets: number; pending: number; pendingPerAddress: number };
export const PAIRING_LIMITS: PairingLimits = { pairingMs: 5 * 60_000, tickets: 4, pending: 8, pendingPerAddress: 2 };

/** A connection that finished the handshake: what the core knows of the other side. */
export type ChannelPeer = Peer & { key: Uint8Array; code: string; address: string };

type Ticket = { id: Uint8Array; secret: Uint8Array; expiresAt: number; approver: boolean };
type Waiting = PendingDevice & { peer: ChannelPeer; timer: ReturnType<typeof setTimeout> };

const ADMIN = new Set(["list_devices", "approve_device", "reject_device", "revoke_device", "set_device", "create_ticket"]);

export type PairingAround = {
  user: string;
  coreKey: Uint8Array;
  note(line: string): void;
  /** Where a ticket says the core can be reached. */
  addresses(): string[];
  /** Live channel peers, approved or waiting. */
  live(): Iterable<ChannelPeer>;
  /** Sends to every local connection. */
  local(message: CoreMessage): void;
  welcome(peer: Peer): void;
};

/** Who may pair, by ticket, by code or by key, and the requests that manage devices. */
export class Pairing {
  readonly store: DeviceStore;
  private tickets: Ticket[] = [];
  private readonly waiting = new Map<string, Waiting>();

  constructor(
    data: string,
    private readonly around: PairingAround,
    private readonly limits: PairingLimits = PAIRING_LIMITS,
  ) {
    this.store = new DeviceStore(data);
  }

  /** Whether `peer` may manage devices: always on the core's machine, else by its stored flag. */
  mayApprove(peer: Peer): boolean {
    return peer.local || (peer.device !== undefined && this.store.byId(peer.device.id)?.approver === true);
  }

  /**
   * A channel peer said hello. A known device is welcomed. A valid ticket pairs it at once. Anything
   * else waits for the owner, within the caps. True when the welcome must wait.
   */
  hello(peer: ChannelPeer, hello: Hello): boolean {
    const known = this.store.byKey(peer.key);
    if (known) {
      this.admit(peer, this.store.update(known.id, { lastSeen: Date.now() })!);
      this.push();
      return false;
    }
    const name = typeof hello.pair?.name === "string" && hello.pair.name.trim() ? hello.pair.name.trim().slice(0, 64) : undefined;
    const ticket = hello.pair?.ticket;
    if (ticket) {
      const device = this.redeem(peer, ticket, name);
      if (!device) {
        peer.send({ type: "error", code: "forbidden", message: "this ticket is not valid: ask for a new one" });
        peer.close();
        return true;
      }
      this.admit(peer, device);
      this.paired(device, "ticket");
      return false;
    }
    this.sweep();
    const fromHere = [...this.waiting.values()].filter((w) => w.address === peer.address).length;
    if (this.waiting.size >= this.limits.pending || fromHere >= this.limits.pendingPerAddress) {
      this.around.note(`pairing refused from ${peer.address}: too many devices waiting`);
      peer.send({ type: "error", code: "forbidden", message: "too many devices are waiting to pair: try again later" });
      peer.close();
      return true;
    }
    const pending = toHex(crypto.getRandomValues(new Uint8Array(6)));
    const at = Date.now();
    const timer = setTimeout(() => this.drop(pending, "the owner did not approve this device in time"), this.limits.pairingMs);
    (timer as { unref?(): void }).unref?.();
    const entry: Waiting = {
      pending,
      device: deviceId(peer.key),
      key: toHex(peer.key),
      ...(name ? { name } : {}),
      code: peer.code,
      address: peer.address,
      at,
      expiresAt: at + this.limits.pairingMs,
      peer,
      timer,
    };
    this.waiting.set(pending, entry);
    this.around.note(`device ${entry.device} from ${peer.address} waits for approval`);
    peer.send({ type: "pending", code: peer.code, expiresAt: entry.expiresAt });
    this.push();
    return true;
  }

  /** A waiting peer went away. */
  gone(peer: Peer) {
    for (const [id, w] of this.waiting) if (w.peer === peer) this.drop(id);
  }

  /** Answers device requests. Undefined for any other request. */
  request(peer: Peer, r: Request): Result | undefined {
    if (!ADMIN.has(r.type)) return undefined;
    if (!this.mayApprove(peer)) throw new WispError("forbidden", "this device may not manage devices: an approver or the core's machine can");
    const done: Result = { type: "done" };
    const approverFlag = (asked: unknown) => (typeof asked === "boolean" ? asked : peer.local);
    switch (r.type) {
      case "list_devices":
        return this.listing();
      case "create_ticket": {
        this.sweep();
        if (this.tickets.length >= this.limits.tickets) this.tickets.shift();
        const ticket: Ticket = {
          id: crypto.getRandomValues(new Uint8Array(8)),
          secret: crypto.getRandomValues(new Uint8Array(16)),
          expiresAt: Date.now() + this.limits.pairingMs,
          approver: approverFlag(r.approver),
        };
        this.tickets.push(ticket);
        const addresses = this.around.addresses();
        this.around.note(`ticket made by ${who(peer)}`);
        return { type: "ticket", ticket: encodeTicket({ id: ticket.id, secret: ticket.secret, coreKey: this.around.coreKey, addresses }), expiresAt: ticket.expiresAt };
      }
      case "approve_device": {
        const name = typeof r.name === "string" ? r.name.trim().slice(0, 64) : "";
        if (!name) throw new WispError("bad_request", "a device needs a name");
        if (typeof r.pending === "string") {
          const w = this.waiting.get(r.pending);
          if (!w) throw new WispError("bad_request", "no device waits under that id: it may have gone or expired");
          this.forget(r.pending);
          const device = this.store.add(w.peer.key, name, approverFlag(r.approver));
          this.admit(w.peer, device);
          this.paired(device, "code");
          return done;
        }
        const key = typeof r.key === "string" ? fromHex(r.key) : undefined;
        if (!key || key.length !== 32) throw new WispError("bad_request", "approve_device needs pending, or key as 64 hex characters");
        this.paired(this.store.add(key, name, approverFlag(r.approver)), "key");
        return done;
      }
      case "reject_device":
        if (!this.waiting.has(r.pending)) throw new WispError("bad_request", "no device waits under that id");
        this.drop(r.pending, "the owner turned this device away");
        return done;
      case "revoke_device": {
        if (!this.store.remove(r.device)) throw new WispError("bad_request", `no device ${r.device}`);
        for (const p of this.around.live()) if (p.device?.id === r.device) p.drop("was revoked");
        this.around.note(`device ${r.device} revoked by ${who(peer)}`);
        this.push();
        return done;
      }
      case "set_device": {
        const change: { name?: string; approver?: boolean } = {};
        if (r.name !== undefined) {
          if (typeof r.name !== "string" || !r.name.trim()) throw new WispError("bad_request", "a device needs a name");
          change.name = r.name.trim().slice(0, 64);
        }
        if (r.approver !== undefined) {
          if (typeof r.approver !== "boolean") throw new WispError("bad_request", "approver is true or false");
          change.approver = r.approver;
        }
        if (!this.store.update(r.device, change)) throw new WispError("bad_request", `no device ${r.device}`);
        this.push();
        return done;
      }
    }
    return undefined;
  }

  /** The devices and the waiting, to every connection that may manage them. */
  push() {
    const message = this.listing();
    this.around.local(message);
    for (const p of this.around.live()) if (p.device && p.greeted && this.mayApprove(p)) p.send(message);
  }

  private listing(): Extract<Result, { type: "devices" }> {
    this.sweep();
    const connected = new Set([...this.around.live()].flatMap((p) => (p.device ? [p.device.id] : [])));
    return {
      type: "devices",
      devices: this.store.list().map((d) => ({ ...d, connected: connected.has(d.id) })),
      pending: [...this.waiting.values()].map(({ peer: _, timer: __, ...w }) => w),
    };
  }

  /** A ticket's secret, once: burnt whether it matches or not, compared in constant time. */
  private redeem(peer: ChannelPeer, presented: { id: string; secret: string }, name: string | undefined): StoredDevice | undefined {
    this.sweep();
    const id = typeof presented.id === "string" ? fromHex(presented.id) : undefined;
    const secret = typeof presented.secret === "string" ? fromHex(presented.secret) : undefined;
    const ticket = id ? this.tickets.find((t) => equalBytes(t.id, id)) : undefined;
    if (!ticket) return undefined;
    this.tickets = this.tickets.filter((t) => t !== ticket);
    if (!secret || !equalBytes(ticket.secret, secret)) {
      this.around.note(`a ticket was presented with a wrong secret from ${peer.address}: it is burnt`);
      return undefined;
    }
    return this.store.add(peer.key, name ?? `device ${deviceId(peer.key).slice(0, 6)}`, ticket.approver);
  }

  private admit(peer: ChannelPeer, device: StoredDevice) {
    peer.device = { id: device.id, name: device.name };
    peer.by = { kind: "user", name: this.around.user, device: peer.device };
    this.around.welcome(peer);
  }

  private paired(device: StoredDevice, how: "ticket" | "code" | "key") {
    this.around.note(`device ${device.id} "${device.name}" paired by ${how}`);
    const message = { type: "device_paired" as const, device: { ...device, connected: how !== "key" } satisfies Device, how };
    this.around.local(message);
    for (const p of this.around.live()) if (p.device && p.greeted && this.mayApprove(p)) p.send(message);
    this.push();
  }

  private drop(pending: string, why?: string) {
    const w = this.forget(pending);
    if (!w) return;
    if (why) {
      w.peer.send({ type: "error", code: "forbidden", message: why });
      w.peer.close();
    }
    this.push();
  }

  private forget(pending: string): Waiting | undefined {
    const w = this.waiting.get(pending);
    if (!w) return undefined;
    clearTimeout(w.timer);
    this.waiting.delete(pending);
    return w;
  }

  private sweep() {
    const now = Date.now();
    this.tickets = this.tickets.filter((t) => t.expiresAt > now);
  }

  stop() {
    for (const id of [...this.waiting.keys()]) this.forget(id);
  }
}

function who(peer: Peer): string {
  return peer.device ? `device ${peer.device.name}` : "the core's machine";
}
