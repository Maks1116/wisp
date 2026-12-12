import type { ServerWebSocket } from "bun";
import { toHex } from "../wire/bytes.ts";
import { Handshake, NoiseError, type CipherState, type KeyPair } from "../wire/noise.ts";
import { RELAY_CLOSE, RELAY_PROLOGUE, type RelayNotice } from "../wire/relay.ts";
import { printable, type Refusals } from "../wire/text.ts";
import type { RelayLimits } from "./limits.ts";
import type { Bucket, Paced } from "./pipe.ts";

/** What the relay keeps on each socket. */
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

/**
 * The relay's side of each core's control channel: the handshake under the relay prologue, the
 * newest connection proving a key taking over, notices of waiting devices, and keepalives.
 */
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

  /** Sends one message to a core. A send Bun had to drop ends the channel: the notice would be lost. */
  function send(control: Sock, message: RelayNotice) {
    if (control.send(control.data.send!.encrypt(EMPTY, new TextEncoder().encode(JSON.stringify(message)))) !== 0) return;
    refusals.log(control.data.address, `relay: cut core ${control.data.core!.slice(0, 12)}: its control channel is full`);
    control.terminate();
  }

  const notify = (control: Sock, device: Sock) => send(control, { type: "device", id: device.data.id!, address: device.data.address });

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
        // A ping or anything else from the core: decrypted to prove it, and counted as heard.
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
      if (around.allow && !around.allow.has(key)) return shut(ws, RELAY_CLOSE.notAllowed.code, RELAY_CLOSE.notAllowed.reason);
      d.core = key;
      const c = around.coreOf(key);
      // The newest connection that proves a key wins: the older is most often a dead socket after a
      // network change, and only the holder of the private key can make a new one.
      const old = c.control;
      c.control = ws;
      if (old) shut(old, RELAY_CLOSE.replaced.code, RELAY_CLOSE.replaced.reason);
      // Anyone can prove some key when there is no allow list: by source, like any stranger's line.
      refusals.log(d.address, `relay: core ${key.slice(0, 12)} connected from ${printable(d.address)}, ${cores.size} cores`);
      for (const device of c.pending.values()) notify(ws, device);
    } catch (error) {
      refusals.log(d.address, `relay: closed a control connection from ${printable(d.address)}: ${error instanceof NoiseError ? error.message : "a bad message"}`);
      ws.terminate();
    }
  }

  /** A control socket closed. Devices still waiting for its core are told the core is gone. */
  function closed(ws: Sock, code: number, reason: string) {
    const d = ws.data;
    if (d.hs) around.shaken();
    const c = d.core ? cores.get(d.core) : undefined;
    if (c?.control !== ws) return;
    c.control = undefined;
    refusals.log(d.address, `relay: core ${d.core!.slice(0, 12)} left: ${printable(reason || code)}`);
    for (const device of c.pending.values()) shut(device, RELAY_CLOSE.notConnected.code, RELAY_CLOSE.notConnected.reason);
  }

  /** Every keepalive: a ping to each core, and a cut for one silent too long. */
  function tick() {
    const now = Date.now();
    for (const c of cores.values()) {
      const ws = c.control;
      if (!ws) continue;
      if (now - ws.data.heard! > around.limits.silenceMs) {
        refusals.log(ws.data.address, `relay: cut core ${ws.data.core!.slice(0, 12)}: silent for ${Math.round((now - ws.data.heard!) / 1000)} s`);
        ws.terminate();
      } else send(ws, { type: "ping" });
    }
  }

  return { opened, frame, closed, notify, tick };
}
