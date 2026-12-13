import type { ServerWebSocket } from "bun";
import { toHex } from "../wire/bytes.ts";
import { type CipherState, Handshake, type KeyPair, NoiseError } from "../wire/noise.ts";
import { RELAY_CLOSE, RELAY_PROLOGUE, type RelayNotice } from "../wire/relay.ts";
import { printable, type Refusals } from "../wire/text.ts";
import type { RelayLimits } from "./limits.ts";
import type { Bucket, Paced } from "./pipe.ts";

export type Conn = Paced & {
  kind: "control" | "device" | "data" | "refuse";
  address: string;
  /** Counted against the source's open connections: all but a core's data connections. */
  charged: boolean;
  core?: string;
  id?: string;
  refuse?: { code: number; reason: string };
  hs?: Handshake;
  send?: CipherState;
  receive?: CipherState;
  /** When the control channel last heard from its core. */
  heard?: number;
  timer?: ReturnType<typeof setTimeout>;
  early?: Uint8Array[];
  earlyBytes?: number;
};
export type Sock = ServerWebSocket<Conn>;
/** One core: its control socket, devices waiting (and upgrades on their way to waiting), data sockets. */
export type CoreState = { control?: Sock; pending: Map<string, Sock>; reserved: number; data: number; bucket: Bucket };

const EMPTY = new Uint8Array(0);

/** The relay's side of each core's control channel. */
export function controlChannels(around: {
  key: KeyPair;
  limits: RelayLimits;
  allow?: Set<string>;
  cores: Map<string, CoreState>;
  coreOf(key: string): CoreState;
  refusals: Refusals;
  shut(ws: Sock, code: number, reason: string): void;
  /** A control handshake finished or ended. */
  shaken(): void;
}) {
  const { cores, refusals, shut } = around;

  /** A send Bun had to drop ends the channel: the notice would be lost. */
  function send(control: Sock, message: RelayNotice) {
    const plaintext = new TextEncoder().encode(JSON.stringify(message));
    if (control.send(control.data.send!.encrypt(EMPTY, plaintext)) !== 0) return;
    refusals.log(
      control.data.address,
      `relay: cut core ${control.data.core!.slice(0, 12)}: its control channel is full`,
    );
    control.terminate();
  }

  const notify = (control: Sock, device: Sock) =>
    send(control, { type: "device", id: device.data.id!, address: device.data.address });

  function opened(ws: Sock) {
    const d = ws.data;
    d.hs = new Handshake("responder", around.key, { prologue: RELAY_PROLOGUE });
    d.timer = setTimeout(() => {
      refusals.log(d.address, `relay: cut a control connection from ${printable(d.address)}: no handshake in time`);
      ws.terminate();
    }, around.limits.handshakeMs);
  }

  function frame(ws: Sock, bytes: Uint8Array) {
    const d = ws.data;
    try {
      if (!d.hs) {
        // Anything from the core, a ping included, is decrypted to prove it.
        d.receive!.decrypt(EMPTY, bytes);
        d.heard = Date.now();
        return;
      }
      if (d.hs.read(bytes).length) throw new NoiseError("a handshake payload");
      if (d.hs.writes) ws.send(d.hs.write());
      if (!d.hs.done) return;
      const key = toHex(d.hs.remoteStatic!);
      Object.assign(d, d.hs.split());
      d.hs = undefined;
      d.heard = Date.now();
      around.shaken();
      clearTimeout(d.timer);
      if (around.allow && !around.allow.has(key)) {
        return shut(ws, RELAY_CLOSE.notAllowed.code, RELAY_CLOSE.notAllowed.reason);
      }
      d.core = key;
      const c = around.coreOf(key);
      const old = c.control;
      c.control = ws;
      if (old) shut(old, RELAY_CLOSE.replaced.code, RELAY_CLOSE.replaced.reason);
      // Anyone can prove some key when there is no allow list, so this is limited by source.
      refusals.log(
        d.address,
        `relay: core ${key.slice(0, 12)} connected from ${printable(d.address)}, ${cores.size} cores`,
      );
      for (const device of c.pending.values()) notify(ws, device);
    } catch (error) {
      const why = error instanceof NoiseError ? error.message : "a bad message";
      refusals.log(d.address, `relay: closed a control connection from ${printable(d.address)}: ${why}`);
      ws.terminate();
    }
  }

  function closed(ws: Sock, code: number, reason: string) {
    const d = ws.data;
    if (d.hs) around.shaken();
    const c = d.core ? cores.get(d.core) : undefined;
    if (c?.control !== ws) return;
    c.control = undefined;
    refusals.log(d.address, `relay: core ${d.core!.slice(0, 12)} left: ${printable(reason || code)}`);
    for (const device of c.pending.values()) {
      shut(device, RELAY_CLOSE.notConnected.code, RELAY_CLOSE.notConnected.reason);
    }
  }

  function tick() {
    const now = Date.now();
    for (const c of cores.values()) {
      const ws = c.control;
      if (!ws) continue;
      const silent = now - ws.data.heard!;
      if (silent > around.limits.silenceMs) {
        const seconds = Math.round(silent / 1000);
        refusals.log(ws.data.address, `relay: cut core ${ws.data.core!.slice(0, 12)}: silent for ${seconds} s`);
        ws.terminate();
      } else {
        send(ws, { type: "ping" });
      }
    }
  }

  return { opened, frame, closed, notify, tick };
}
