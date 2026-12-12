import type { Server, ServerWebSocket } from "bun";
import { networkInterfaces } from "node:os";
import { MAX_LINE, type CoreInfo, type Request, type Result } from "../protocol.ts";
import { toHex } from "../wire/bytes.ts";
import { MAX_MESSAGE, type KeyPair } from "../wire/noise.ts";
import { relayDeviceUrl } from "../wire/relay.ts";
import { Refusals, printable } from "../wire/text.ts";
import { channels, type Channel, type FrameSocket } from "./channel.ts";
import { hostPort } from "./config.ts";
import { deviceRequest, isDeviceRequest } from "./device-admin.ts";
import { DeviceStore, StoreProblem, coreKeyPair } from "./devices.ts";
import { PAIRING_LIMITS, Pairing, type ChannelPeer, type PairingLimits } from "./pairing.ts";
import { STALL_MS, type Peer, type StreamPeer } from "./peer.ts";
import { relayLink, type Backoff } from "./relay-link.ts";
import type { CoreInside, RemoteLayer } from "./server.ts";
import { WispError } from "./session.ts";

/** Limits on what anyone on the network can make the core do before it knows them. */
export type RemoteLimits = PairingLimits & {
  /** Time from opening to a settled hello: welcomed, waiting with its code shown, or refused. */
  handshakeMs: number;
  /** Handshakes under way at once. */
  handshakes: number;
  /** New connections per minute, from one address and in all. A relayed device counts as `relay:<its address>`. */
  perAddress: number;
  perMinute: number;
  /** How long a device may take none of what is queued for it. */
  stallMs: number;
  /** Reconnecting to the relay. */
  relayBackoff?: Backoff;
};

export const LIMITS: RemoteLimits = { ...PAIRING_LIMITS, handshakeMs: 10_000, handshakes: 16, perAddress: 20, perMinute: 120, stallMs: STALL_MS };

type Socket = { address: string; channel?: Channel };

/**
 * The encrypted listener, a WebSocket where every byte after the upgrade is Noise XX, then the
 * same JSON lines as the Unix socket, and the link to a relay that carries the same channel. Each
 * is off until `[remote] listen` or `relay` names an address. The core's key and the device list
 * are read when one first starts: a bad file leaves both off with a `problem` and the core running.
 */
export function remoteLayer(limits: Partial<RemoteLimits> = {}): (core: CoreInside) => RemoteLayer {
  const l = { ...LIMITS, ...limits };
  return (core) => {
    const live = new Set<ChannelPeer & StreamPeer>();
    let state: { key: KeyPair; pairing: Pairing } | undefined;
    let server: Server<Socket> | undefined;
    let link: ReturnType<typeof relayLink> | undefined;
    let problem: string | undefined;
    const recent: { address: string; at: number }[] = [];
    const refusals = new Refusals(core.note);
    const refused = (address: string, line: string) => refusals.log(address, line);
    const chans = channels({ core, key: () => state!.key, pairing: () => state!.pairing, live, refused, limits: l });

    /** The key and the devices, read once. Undefined, with `problem` set, when a file is bad. */
    function load(): typeof state {
      if (state) return state;
      try {
        const key = coreKeyPair(core.data);
        const store = new DeviceStore(core.data);
        const around = { user: core.user, coreKey: key.publicKey, note: core.note, refused, addresses, live: () => live, local: core.local, welcome: core.welcome };
        state = { key, pairing: new Pairing(store, around, l) };
      } catch (error) {
        if (!(error instanceof StoreProblem)) throw error;
        problem = error.message;
        core.note(`remote: ${problem}. The listener and the relay stay off`);
      }
      return state;
    }

    /** Where a ticket says to dial: the direct addresses, then the relay's. */
    function addresses(): string[] {
      const out: string[] = [];
      if (server) {
        const host = hostPort(core.remote().listen ?? "")?.host ?? "127.0.0.1";
        const wild = host === "0.0.0.0" || host === "::";
        // Link-local IPv6 needs a zone, which a URL cannot carry well: those are left out.
        const hosts = wild
          ? Object.values(networkInterfaces()).flatMap((list) =>
              (list ?? []).filter((i) => !i.internal && (host === "::" || i.family === "IPv4") && !/^fe[89ab]/i.test(i.address)).map((i) => i.address),
            )
          : [host];
        if (!hosts.length) hosts.push(host === "::" ? "::1" : "127.0.0.1");
        out.push(...hosts.map((h) => `ws://${h.includes(":") ? `[${h}]` : h}:${server!.port}/`));
      }
      const relay = core.remote().relay;
      if (link && relay && state) out.push(relayDeviceUrl(relay, state.key.publicKey));
      return out;
    }

    /** Counts a new connection, false when it is one too many. */
    function admit(address: string): boolean {
      const now = Date.now();
      while (recent.length && recent[0]!.at < now - 60_000) recent.shift();
      if (recent.length >= l.perMinute || recent.filter((r) => r.address === address).length >= l.perAddress) return false;
      recent.push({ address, at: now });
      return true;
    }

    let started: { listen?: string; relay?: string } = {};
    function start() {
      problem = undefined;
      const { listen, relay } = core.remote();
      started = { listen, relay };
      if (!listen && !relay) return;
      if (!load()) return;
      if (relay) startRelay(relay);
      if (listen) listenOn(listen);
    }

    function startRelay(url: string) {
      link = relayLink({
        url,
        key: state!.key,
        note: core.note,
        backoff: l.relayBackoff,
        open(sock, address) {
          if (admit(address)) return chans.open(sock, address);
          refused(address, `remote: refused a connection from ${printable(address)}: too many`);
          sock.close(4429, "too many connections, wait a minute");
          return undefined;
        },
      });
    }

    function listenOn(listen: string) {
      const where = hostPort(listen);
      if (!where) {
        problem = `remote.listen ${listen} is not host:port`;
        return;
      }
      try {
        server = Bun.serve<Socket>({
          hostname: where.host,
          port: where.port,
          fetch(request, srv) {
            const address = srv.requestIP(request)?.address ?? "unknown";
            if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") return new Response("wisp speaks only WebSocket here\n", { status: 426 });
            if (!admit(address)) {
              refused(address, `remote: refused a connection from ${printable(address)}: too many`);
              return new Response("too many connections, wait a minute\n", { status: 429 });
            }
            if (srv.upgrade(request, { data: { address } })) return undefined;
            return new Response("upgrade failed\n", { status: 400 });
          },
          websocket: {
            maxPayloadLength: MAX_MESSAGE,
            // Far above one window and one line: Bun drops a frame (send returns 0) only past it.
            backpressureLimit: 4 * MAX_LINE,
            idleTimeout: 0,
            open(ws: ServerWebSocket<Socket>) {
              const sock: FrameSocket = {
                send: (frame) => ws.send(frame) !== 0,
                buffered: () => ws.getBufferedAmount(),
                close: (code, reason) => ws.close(code, reason),
                terminate: () => ws.terminate(),
              };
              ws.data.channel = chans.open(sock, ws.data.address);
            },
            message: (ws, message) => ws.data.channel?.frame(typeof message === "string" ? message : new Uint8Array(message)),
            drain: (ws) => ws.data.channel?.drain(),
            close: (ws) => ws.data.channel?.closed(),
          },
        });
        core.note(`remote: listening on ${where.host}:${server.port}`);
      } catch (error) {
        server = undefined;
        problem = `cannot listen on ${listen}: ${(error as Error).message}`;
        core.note(`remote: ${problem}`);
      }
    }

    function stopAll() {
      server?.stop(true);
      server = undefined;
      link?.stop();
      link = undefined;
      for (const peer of live) peer.drop("the remote listener stopped");
    }

    start();
    return {
      devices(peer: Peer, r: Request): Result | undefined {
        if (!state) {
          if (r.type === "list_devices" && (peer.local || peer.device)) return { type: "devices", devices: [], pending: [] };
          if (isDeviceRequest(r)) throw new WispError("unsupported", problem ?? "remote access has not run yet: set [remote] listen or relay first");
          return undefined;
        }
        return deviceRequest(state.pairing, peer, r);
      },
      holds(peer, hello) {
        if (peer.local) return false;
        state!.pairing.hello(peer as ChannelPeer, hello);
        return true;
      },
      refused: (peer, line) => refused((peer as Partial<ChannelPeer>).address ?? "unknown", line),
      early(peer, message) {
        const owed = state?.pairing.revealing(peer) === true;
        // A reveal no longer owed, as for a device approved by its key meanwhile, is let pass quietly.
        if (message?.type === "pair_reveal") return owed ? (state!.pairing.reveal(peer as ChannelPeer, message.nonce), true) : true;
        if (owed) peer.drop("sent a request before revealing its pairing nonce");
        return owed;
      },
      info(): NonNullable<CoreInfo["remote"]> {
        const { listen, relay } = core.remote();
        const relayProblem = link?.problem();
        return {
          ...(listen ? { listen } : {}),
          listening: server !== undefined,
          ...(server ? { address: `${server.hostname}:${server.port}` } : {}),
          ...(state ? { key: toHex(state.key.publicKey) } : {}),
          ...(problem ? { problem } : {}),
          showEmail: core.remote().showEmail === true,
          ...(relay ? { relay: { url: relay, connected: link?.connected() === true, ...(relayProblem ? { problem: relayProblem } : {}) } } : {}),
        };
      },
      reconfigure() {
        const { listen, relay } = core.remote();
        if (listen === started.listen && relay === started.relay) return;
        stopAll();
        start();
      },
      async stop() {
        state?.pairing.stop();
        stopAll();
      },
    };
  };
}
