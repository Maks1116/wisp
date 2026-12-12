import type { Server, ServerWebSocket } from "bun";
import { networkInterfaces } from "node:os";
import { MAX_LINE, type CoreInfo, type Request, type Result } from "../protocol.ts";
import { toHex } from "../wire/bytes.ts";
import { Handshake, MAX_MESSAGE, MAX_PAYLOAD, NoiseError, type CipherState, type KeyPair } from "../wire/noise.ts";
import { hostPort } from "./config.ts";
import { deviceRequest, isDeviceRequest } from "./device-admin.ts";
import { DeviceStore, StoreProblem, coreKeyPair } from "./devices.ts";
import { Refusals, printable } from "./log-text.ts";
import { PAIRING_LIMITS, Pairing, type ChannelPeer, type PairingLimits } from "./pairing.ts";
import { STALL_MS, streamPeer, type Peer, type StreamPeer } from "./peer.ts";
import type { CoreInside, RemoteLayer } from "./server.ts";
import { WispError } from "./session.ts";

/** Limits on what anyone on the network can make the core do before it knows them. */
export type RemoteLimits = PairingLimits & {
  /** Time from opening to a settled hello: welcomed, waiting with its code shown, or refused. */
  handshakeMs: number;
  /** Handshakes under way at once. */
  handshakes: number;
  /** New connections per minute, from one address and in all. */
  perAddress: number;
  perMinute: number;
  /** How long a device may take none of what is queued for it. */
  stallMs: number;
};

/** Bytes the socket may hold before the peer's own queue takes over. */
const WINDOW = 256 * 1024;

export const LIMITS: RemoteLimits = { ...PAIRING_LIMITS, handshakeMs: 10_000, handshakes: 16, perAddress: 20, perMinute: 120, stallMs: STALL_MS };

type Socket = {
  address: string;
  hs?: Handshake;
  /** Until the handshake is done: it counts against `handshakes`. */
  shaking?: boolean;
  deadline?: ReturnType<typeof setTimeout>;
  send?: CipherState;
  receive?: CipherState;
  peer?: ChannelPeer & StreamPeer;
};

const EMPTY = new Uint8Array(0);

/**
 * The encrypted listener: a WebSocket where every byte after the upgrade is Noise XX, then the
 * same JSON lines as the Unix socket. Off until `[remote] listen` names an address. The core's
 * key and the device list are read when it first starts: a bad file leaves it off with a
 * `problem` and the core running.
 */
export function remoteLayer(limits: Partial<RemoteLimits> = {}): (core: CoreInside) => RemoteLayer {
  const l = { ...LIMITS, ...limits };
  return (core) => {
    const live = new Set<ChannelPeer & StreamPeer>();
    let state: { key: KeyPair; pairing: Pairing } | undefined;
    let server: Server<Socket> | undefined;
    let problem: string | undefined;
    let unfinished = 0;
    const recent: { address: string; at: number }[] = [];
    const refusals = new Refusals(core.note);
    const refused = (address: string, line: string) => refusals.log(address, line);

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
        core.note(`remote: ${problem}. The listener stays off`);
      }
      return state;
    }

    function addresses(): string[] {
      if (!server) return [];
      const host = hostPort(core.remote().listen ?? "")?.host ?? "127.0.0.1";
      const wild = host === "0.0.0.0" || host === "::";
      // Link-local IPv6 needs a zone, which a URL cannot carry well: those are left out.
      const hosts = wild
        ? Object.values(networkInterfaces()).flatMap((list) =>
            (list ?? []).filter((i) => !i.internal && (host === "::" || i.family === "IPv4") && !/^fe[89ab]/i.test(i.address)).map((i) => i.address),
          )
        : [host];
      if (!hosts.length) hosts.push(host === "::" ? "::1" : "127.0.0.1");
      return hosts.map((h) => `ws://${h.includes(":") ? `[${h}]` : h}:${server!.port}/`);
    }

    /** Counts a new connection, false when it is one too many. */
    function admit(address: string): boolean {
      const now = Date.now();
      while (recent.length && recent[0]!.at < now - 60_000) recent.shift();
      if (recent.length >= l.perMinute || recent.filter((r) => r.address === address).length >= l.perAddress) return false;
      recent.push({ address, at: now });
      return true;
    }

    let started: string | undefined;
    function start() {
      problem = undefined;
      const listen = core.remote().listen;
      started = listen;
      if (!listen) return;
      const where = hostPort(listen);
      if (!where) {
        problem = `remote.listen ${listen} is not host:port`;
        return;
      }
      if (!load()) return;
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
            backpressureLimit: 4 * MAX_LINE,
            idleTimeout: 0,
            open: opened,
            message: received,
            drain: (ws) => ws.data.peer?.drain(),
            close: closed,
          },
        });
        core.note(`remote: listening on ${where.host}:${server.port}`);
      } catch (error) {
        server = undefined;
        problem = `cannot listen on ${listen}: ${(error as Error).message}`;
        core.note(`remote: ${problem}`);
      }
    }

    function opened(ws: ServerWebSocket<Socket>) {
      if (unfinished >= l.handshakes) {
        refused(ws.data.address, `remote: refused ${printable(ws.data.address)}: too many handshakes under way`);
        return ws.close(1013, "too many handshakes under way");
      }
      unfinished++;
      ws.data.shaking = true;
      ws.data.hs = new Handshake("responder", state!.key);
      // One deadline from open until the hello is settled: a channel that never says hello is not kept.
      ws.data.deadline = setTimeout(() => ws.close(1008, "too slow to say hello"), l.handshakeMs);
    }

    function received(ws: ServerWebSocket<Socket>, message: string | Buffer) {
      const s = ws.data;
      if (typeof message === "string") return ws.close(1003, "binary frames only");
      try {
        if (s.hs) return handshake(ws, message);
        s.peer!.receive(s.receive!.decrypt(EMPTY, message));
      } catch (error) {
        refused(s.address, `remote: closed ${printable(s.address)}: ${error instanceof NoiseError ? error.message : "a bad message"}`);
        ws.terminate();
      }
    }

    function handshake(ws: ServerWebSocket<Socket>, message: Uint8Array) {
      const s = ws.data;
      const hs = s.hs!;
      if (hs.read(message).length) throw new NoiseError("a handshake payload, which must be empty");
      if (hs.writes) ws.send(hs.write());
      if (!hs.done) return;
      shaken(s);
      const { send, receive } = hs.split();
      Object.assign(s, { send, receive });
      const peer = streamPeer(
        {
          write(bytes) {
            // Takes nothing while the socket holds a window's worth: the peer queues and paces
            // replays, and `drain` resumes. Bun drops a frame (send returns 0) only past
            // `backpressureLimit`, far above one window and one line. A lost frame would break the
            // nonce sequence, so it ends the channel.
            if (ws.getBufferedAmount() > WINDOW) return 0;
            for (let at = 0; at < bytes.length && !peer.dead; at += MAX_PAYLOAD)
              if (ws.send(send.encrypt(EMPTY, bytes.subarray(at, at + MAX_PAYLOAD))) === 0) peer.drop("could not be sent a frame");
            return bytes.length;
          },
          end: () => ws.close(1000),
          terminate: () => ws.terminate(),
        },
        { local: false, by: { kind: "user", name: core.user } },
        {
          line: core.line,
          gone(p, why) {
            live.delete(peer);
            state!.pairing.gone(p);
            core.gone(p, why);
            if (p.device) state!.pairing.push();
          },
        },
        l.stallMs,
      ) as ChannelPeer & StreamPeer;
      Object.assign(peer, { key: hs.remoteStatic!, hash: hs.hash, address: s.address, settle: () => clearTimeout(s.deadline) });
      s.hs = undefined;
      s.peer = peer;
      live.add(peer);
    }

    function shaken(s: Socket) {
      if (!s.shaking) return;
      s.shaking = false;
      unfinished--;
    }

    function closed(ws: ServerWebSocket<Socket>) {
      shaken(ws.data);
      clearTimeout(ws.data.deadline);
      const peer = ws.data.peer;
      if (peer && !peer.dead) peer.drop("closed the channel");
    }

    function stopListening() {
      server?.stop(true);
      server = undefined;
      for (const peer of live) peer.drop("the remote listener stopped");
    }

    start();
    return {
      devices(peer: Peer, r: Request): Result | undefined {
        if (!state) {
          if (r.type === "list_devices" && (peer.local || peer.device)) return { type: "devices", devices: [], pending: [] };
          if (isDeviceRequest(r)) throw new WispError("unsupported", problem ?? "the remote listener has not run yet: set [remote] listen first");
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
        if (peer.local || !state?.pairing.revealing(peer)) return false;
        if (message?.type === "pair_reveal") state.pairing.reveal(peer as ChannelPeer, message.nonce);
        else peer.drop("sent a request before revealing its pairing nonce");
        return true;
      },
      info(): NonNullable<CoreInfo["remote"]> {
        const listen = core.remote().listen;
        return {
          ...(listen ? { listen } : {}),
          listening: server !== undefined,
          ...(server ? { address: `${server.hostname}:${server.port}` } : {}),
          ...(state ? { key: toHex(state.key.publicKey) } : {}),
          ...(problem ? { problem } : {}),
          showEmail: core.remote().showEmail === true,
        };
      },
      reconfigure() {
        if (core.remote().listen === started) return;
        stopListening();
        start();
      },
      async stop() {
        state?.pairing.stop();
        stopListening();
      },
    };
  };
}
