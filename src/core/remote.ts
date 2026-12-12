import type { Server, ServerWebSocket } from "bun";
import { networkInterfaces } from "node:os";
import type { CoreInfo } from "../protocol.ts";
import { toHex } from "../wire/bytes.ts";
import { Handshake, MAX_MESSAGE, MAX_PAYLOAD, NoiseError, type CipherState } from "../wire/noise.ts";
import { pairingCode } from "../wire/pairing.ts";
import { hostPort } from "./config.ts";
import { coreKeyPair } from "./devices.ts";
import { PAIRING_LIMITS, Pairing, type ChannelPeer, type PairingLimits } from "./pairing.ts";
import { MAX_BUFFERED, streamPeer, type StreamPeer } from "./peer.ts";
import type { CoreInside, RemoteLayer } from "./server.ts";

/** Limits on what anyone on the network can make the core do before it knows them. */
export type RemoteLimits = PairingLimits & {
  /** Time to finish a handshake. */
  handshakeMs: number;
  /** Handshakes under way at once. */
  handshakes: number;
  /** New connections per minute, from one address and in all. */
  perAddress: number;
  perMinute: number;
};

export const LIMITS: RemoteLimits = { ...PAIRING_LIMITS, handshakeMs: 10_000, handshakes: 16, perAddress: 20, perMinute: 120 };

type Socket = {
  address: string;
  hs?: Handshake;
  timer?: ReturnType<typeof setTimeout>;
  send?: CipherState;
  receive?: CipherState;
  peer?: ChannelPeer & StreamPeer;
};

const EMPTY = new Uint8Array(0);

/**
 * The encrypted listener: a WebSocket where every byte after the upgrade is Noise XX, then the
 * same JSON lines as the Unix socket. Off until `[remote] listen` names an address.
 */
export function remoteLayer(limits: Partial<RemoteLimits> = {}): (core: CoreInside) => RemoteLayer {
  const l = { ...LIMITS, ...limits };
  return (core) => {
    const key = coreKeyPair(core.data);
    const live = new Set<ChannelPeer & StreamPeer>();
    let server: Server<Socket> | undefined;
    let problem: string | undefined;
    let unfinished = 0;
    const recent: { address: string; at: number }[] = [];
    const pairing = new Pairing(core.data, {
      user: core.user,
      coreKey: key.publicKey,
      note: core.note,
      addresses,
      live: () => live,
      local: core.local,
      welcome: (peer) => core.welcome(peer),
    }, l);

    function addresses(): string[] {
      if (!server) return [];
      const host = hostPort(core.remote().listen ?? "")?.host ?? "127.0.0.1";
      const wild = host === "0.0.0.0" || host === "::";
      const hosts = wild
        ? Object.values(networkInterfaces()).flatMap((list) => (list ?? []).filter((i) => !i.internal && (host === "::" || i.family === "IPv4")).map((i) => i.address))
        : [host];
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
      try {
        server = Bun.serve<Socket>({
          hostname: where.host,
          port: where.port,
          fetch(request, srv) {
            const address = srv.requestIP(request)?.address ?? "unknown";
            if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") return new Response("wisp speaks only WebSocket here\n", { status: 426 });
            if (!admit(address)) {
              core.note(`remote: refused a connection from ${address}: too many`);
              return new Response("too many connections, wait a minute\n", { status: 429 });
            }
            if (srv.upgrade(request, { data: { address } })) return undefined;
            return new Response("upgrade failed\n", { status: 400 });
          },
          websocket: {
            maxPayloadLength: MAX_MESSAGE,
            idleTimeout: 0,
            open: opened,
            message: received,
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
      if (unfinished >= l.handshakes) return ws.close(1013, "too many handshakes under way");
      unfinished++;
      ws.data.hs = new Handshake("responder", key);
      ws.data.timer = setTimeout(() => ws.close(1008, "the handshake took too long"), l.handshakeMs);
    }

    function received(ws: ServerWebSocket<Socket>, message: string | Buffer) {
      const s = ws.data;
      if (typeof message === "string") return ws.close(1003, "binary frames only");
      try {
        if (s.hs) return handshake(ws, message);
        const bytes = s.receive!.decrypt(EMPTY, message);
        s.peer!.receive(bytes);
      } catch (error) {
        core.note(`remote: closed ${s.address}: ${error instanceof NoiseError ? error.message : "a bad message"}`);
        ws.terminate();
      }
    }

    function handshake(ws: ServerWebSocket<Socket>, message: Uint8Array) {
      const s = ws.data;
      const hs = s.hs!;
      hs.read(message);
      if (hs.writes) ws.send(hs.write());
      if (!hs.done) return;
      finish(s);
      const { send, receive } = hs.split();
      Object.assign(s, { send, receive });
      const peer = streamPeer(
        {
          write(bytes) {
            for (let at = 0; at < bytes.length; at += MAX_PAYLOAD) ws.send(send.encrypt(EMPTY, bytes.subarray(at, at + MAX_PAYLOAD)));
            if (ws.getBufferedAmount() > MAX_BUFFERED) peer.drop(`fell ${ws.getBufferedAmount()} bytes behind`);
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
            pairing.gone(p);
            core.gone(p, why);
            if (p.device) pairing.push();
          },
        },
      ) as ChannelPeer & StreamPeer;
      Object.assign(peer, { key: hs.remoteStatic!, code: pairingCode(hs.hash), address: s.address });
      s.hs = undefined;
      s.peer = peer;
      live.add(peer);
    }

    function finish(s: Socket) {
      if (!s.timer) return;
      clearTimeout(s.timer);
      s.timer = undefined;
      unfinished--;
    }

    function closed(ws: ServerWebSocket<Socket>) {
      finish(ws.data);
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
      devices: (peer, r) => pairing.request(peer, r),
      holds(peer, hello) {
        if (peer.local) return false;
        pairing.hello(peer as ChannelPeer, hello);
        return true;
      },
      info(): NonNullable<CoreInfo["remote"]> {
        const listen = core.remote().listen;
        return {
          ...(listen ? { listen } : {}),
          listening: server !== undefined,
          ...(server ? { address: `${server.hostname}:${server.port}` } : {}),
          key: toHex(key.publicKey),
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
        pairing.stop();
        stopListening();
      },
    };
  };
}
