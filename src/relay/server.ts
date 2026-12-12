import type { Server, ServerWebSocket } from "bun";
import { MAX_LINE } from "../protocol.ts";
import { toHex } from "../wire/bytes.ts";
import { Handshake, MAX_MESSAGE, NoiseError, type CipherState } from "../wire/noise.ts";
import { CONTROL_PATH, DATA_PATH, DEVICE_PATH, RELAY_CLOSE, RELAY_PROLOGUE, type RelayNotice } from "../wire/relay.ts";
import { Refusals, printable } from "../wire/text.ts";
import { Bucket, drained, forward, hold, passOn, release, type Paced } from "./pipe.ts";
import { RELAY_LIMITS, type RelayOptions } from "./limits.ts";
import { securityHeaders, serveStatic } from "./static.ts";

/** How long a peer has to answer a close before its socket is cut. */
const GRACE_MS = 2000;

export { RELAY_LIMITS, type RelayLimits, type RelayOptions } from "./limits.ts";

type Conn = Paced & {
  kind: "control" | "device" | "data" | "refuse";
  address: string;
  core?: string;
  id?: string;
  refuse?: { code: number; reason: string };
  hs?: Handshake;
  send?: CipherState;
  receive?: CipherState;
  timer?: ReturnType<typeof setTimeout>;
  early?: Uint8Array[];
  earlyBytes?: number;
  counted?: boolean;
};
type Sock = ServerWebSocket<Conn>;
type CoreState = { control?: Sock; pending: Map<string, Sock>; data: number; bucket: Bucket };

/** The relay: copies frames between a device and its core, and never reads them. */
export function startRelay(options: RelayOptions) {
  const l = { ...RELAY_LIMITS, ...options.limits };
  const cores = new Map<string, CoreState>();
  const pending = new Map<string, Sock>();
  const open = new Map<string, number>();
  const recent: { address: string; at: number }[] = [];
  const refusals = new Refusals(options.note);
  let shaking = 0;
  const coreOf = (key: string) => {
    let c = cores.get(key);
    if (!c) cores.set(key, (c = { pending: new Map(), data: 0, bucket: new Bucket(l.bytesPerSecond) }));
    return c;
  };
  const tidy = (key: string) => {
    const c = cores.get(key);
    if (c && !c.control && !c.pending.size && !c.data) cores.delete(key);
  };

  function admit(address: string): boolean {
    const now = Date.now();
    while (recent.length && recent[0]!.at < now - 60_000) recent.shift();
    if ((open.get(address) ?? 0) >= l.perAddress || recent.filter((r) => r.address === address).length >= l.perAddressPerMinute) return false;
    recent.push({ address, at: now });
    return true;
  }

  function addressOf(request: Request, srv: Server<Conn>): string {
    const seen = srv.requestIP(request)?.address ?? "unknown";
    if (!options.trustProxy) return seen;
    const forwarded = request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim();
    return forwarded && /^[0-9a-fA-F:.]{2,45}$/.test(forwarded) ? forwarded : seen;
  }

  const fresh = (kind: Conn["kind"], address: string, extra: Partial<Conn> = {}): Conn => ({ kind, address, holds: 0, full: false, last: Date.now(), bytes: 0, ...extra });

  function upgrade(request: Request, srv: Server<Conn>, path: string): Response | undefined {
    const address = addressOf(request, srv);
    const refuse = (close: { code: number; reason: string }) => (srv.upgrade(request, { data: fresh("refuse", address, { refuse: close }) }) ? undefined : new Response("upgrade failed\n", { status: 400 }));
    if (!admit(address)) {
      refusals.log(address, `relay: refused ${printable(address)}: too many connections`);
      return new Response("too many connections, wait a minute\n", { status: 429 });
    }
    if (path === CONTROL_PATH) {
      if (shaking >= l.handshakes) return refuse(RELAY_CLOSE.tooMany);
      return srv.upgrade(request, { data: fresh("control", address) }) ? undefined : new Response("upgrade failed\n", { status: 400 });
    }
    if (path.startsWith(DATA_PATH)) {
      const id = path.slice(DATA_PATH.length);
      const device = pending.get(id);
      if (!device) return refuse(RELAY_CLOSE.notPickedUp);
      return srv.upgrade(request, { data: fresh("data", address, { id, core: device.data.core }) }) ? undefined : new Response("upgrade failed\n", { status: 400 });
    }
    const key = path.slice(DEVICE_PATH.length);
    const c = cores.get(key);
    // An unknown key and one whose core is away get the same answer: nothing about the past.
    if (!c?.control) return refuse(RELAY_CLOSE.notConnected);
    if (c.pending.size >= l.pendingPerCore || c.pending.size + c.data >= l.dataPerCore) return refuse(RELAY_CLOSE.tooMany);
    return srv.upgrade(request, { data: fresh("device", address, { core: key }) }) ? undefined : new Response("upgrade failed\n", { status: 400 });
  }

  function notify(control: Sock, device: Sock) {
    const notice: RelayNotice = { type: "device", id: device.data.id!, address: device.data.address };
    control.send(control.data.send!.encrypt(new Uint8Array(0), new TextEncoder().encode(JSON.stringify(notice))));
  }

  /** Closes with a reason the peer can read, and cuts the socket if the peer has not let go after a grace. */
  function shut(ws: ServerWebSocket<Paced>, code: number, reason: string) {
    ws.close(code, reason);
    setTimeout(() => ws.readyState !== 3 && ws.terminate(), GRACE_MS).unref();
  }

  function opened(ws: Sock) {
    const d = ws.data;
    open.set(d.address, (open.get(d.address) ?? 0) + 1);
    d.counted = true;
    if (d.kind === "refuse") return shut(ws, d.refuse!.code, d.refuse!.reason);
    if (d.kind === "control") {
      shaking++;
      d.hs = new Handshake("responder", options.key, { prologue: RELAY_PROLOGUE });
      d.timer = setTimeout(() => {
        refusals.log(d.address, `relay: cut a control connection from ${printable(d.address)}: no handshake in time`);
        ws.terminate();
      }, l.handshakeMs);
      return;
    }
    if (d.kind === "device") {
      const c = cores.get(d.core!);
      if (!c?.control) return shut(ws, RELAY_CLOSE.notConnected.code, RELAY_CLOSE.notConnected.reason);
      d.id = toHex(crypto.getRandomValues(new Uint8Array(16)));
      d.early = [];
      d.earlyBytes = 0;
      d.bucket = c.bucket;
      pending.set(d.id, ws);
      c.pending.set(d.id, ws);
      d.timer = setTimeout(() => shut(ws, RELAY_CLOSE.notPickedUp.code, RELAY_CLOSE.notPickedUp.reason), l.pickupMs);
      return notify(c.control, ws);
    }
    // A data connection: the core picked a device up. Join the two and pass on what the device sent.
    const device = pending.get(d.id!);
    if (!device || device.readyState !== 1) return shut(ws, RELAY_CLOSE.notPickedUp.code, RELAY_CLOSE.notPickedUp.reason);
    const c = coreOf(d.core!);
    pending.delete(d.id!);
    c.pending.delete(d.id!);
    clearTimeout(device.data.timer);
    c.data++;
    d.bucket = c.bucket;
    d.other = device;
    device.data.other = ws;
    for (const frame of device.data.early!.splice(0)) forward(device, frame, l.highWater, (code, reason) => endPair(ws, code, reason));
    release(device);
  }

  function control(ws: Sock, frame: Uint8Array) {
    const d = ws.data;
    try {
      if (!d.hs) {
        d.receive!.decrypt(new Uint8Array(0), frame);
        return;
      }
      if (d.hs.read(frame).length) throw new NoiseError("a handshake payload");
      if (d.hs.writes) ws.send(d.hs.write());
      if (!d.hs.done) return;
      const key = toHex(d.hs.remoteStatic!);
      Object.assign(d, d.hs.split());
      d.hs = undefined;
      shaking--;
      clearTimeout(d.timer);
      if (options.allow && !options.allow.has(key)) return shut(ws, RELAY_CLOSE.notAllowed.code, RELAY_CLOSE.notAllowed.reason);
      d.core = key;
      const c = coreOf(key);
      // The newest connection that proves a key wins: the older is most often a dead socket after a
      // network change, and only the holder of the private key can make a new one.
      const old = c.control;
      c.control = ws;
      if (old) shut(old, RELAY_CLOSE.replaced.code, RELAY_CLOSE.replaced.reason);
      options.note(`relay: core ${key.slice(0, 12)} connected from ${printable(d.address)}, ${cores.size} cores`);
      for (const device of c.pending.values()) notify(ws, device);
    } catch (error) {
      refusals.log(d.address, `relay: closed a control connection from ${printable(d.address)}: ${error instanceof NoiseError ? error.message : "a bad message"}`);
      ws.terminate();
    }
  }

  function received(ws: Sock, message: string | Buffer) {
    const d = ws.data;
    if (typeof message === "string") return shut(ws, 1003, "binary frames only");
    const frame = new Uint8Array(message);
    if (d.kind === "control") return control(ws, frame);
    if (d.other) {
      options.tap?.(frame);
      return forward(ws, frame, l.highWater, (code, reason) => endPair(ws, code, reason));
    }
    if (d.kind === "device" && d.early) {
      d.earlyBytes! += frame.length;
      if (d.earlyBytes! > l.earlyBytes) return shut(ws, RELAY_CLOSE.tooFast.code, RELAY_CLOSE.tooFast.reason);
      d.early.push(frame);
      if (d.early.length === 1) hold(ws);
    }
  }

  function endPair(ws: Sock, code: number, reason: string) {
    for (const s of [ws, ws.data.other]) {
      if (!s || s.data.closing || s.readyState !== 1) continue;
      s.data.closing = true;
      shut(s, code, reason);
    }
  }

  function closed(ws: Sock, code: number, reason: string) {
    const d = ws.data;
    if (d.counted) open.set(d.address, (open.get(d.address) ?? 1) - 1);
    if (open.get(d.address) === 0) open.delete(d.address);
    clearTimeout(d.timer);
    if (d.kind === "control") {
      if (d.hs) shaking--;
      const c = d.core ? cores.get(d.core) : undefined;
      if (c?.control === ws) {
        c.control = undefined;
        options.note(`relay: core ${d.core!.slice(0, 12)} left: ${printable(reason || code)}`);
        for (const device of c.pending.values()) shut(device, RELAY_CLOSE.notConnected.code, RELAY_CLOSE.notConnected.reason);
        tidy(d.core!);
      }
      return;
    }
    if (d.kind === "device" && d.id && pending.get(d.id) === ws) {
      pending.delete(d.id);
      cores.get(d.core!)?.pending.delete(d.id);
      tidy(d.core!);
    }
    const other = d.other;
    if (!other) return;
    const c = cores.get(d.core!);
    if (d.kind === "data" && c) c.data--;
    if (!other.data.closing && other.readyState === 1) {
      other.data.closing = true;
      shut(other, ...passOn(code, reason));
      const [up, down] = d.kind === "device" ? [d.bytes, other.data.bytes] : [other.data.bytes, d.bytes];
      // Keyed by the device's address, so one source cannot fill the log however many times it connects.
      const device = d.kind === "device" ? d : (other.data as Conn);
      refusals.log(device.address, `relay: a device of core ${d.core!.slice(0, 12)} from ${printable(device.address)} closed after ${up} bytes up and ${down} down: ${printable(reason || code)}`);
    }
    if (d.core) tidy(d.core);
  }

  const joined = new Set<Sock>();
  const idle = setInterval(() => {
    const now = Date.now();
    for (const ws of joined) if (now - ws.data.last > l.idleMs) endPair(ws, RELAY_CLOSE.idle.code, RELAY_CLOSE.idle.reason);
  }, Math.max(50, Math.min(l.idleMs / 4, 5000)));

  const server = Bun.serve<Conn>({
    hostname: options.hostname,
    port: options.port,
    ...(options.tls ? { tls: { cert: Bun.file(options.tls.cert), key: Bun.file(options.tls.key) } } : {}),
    fetch(request, srv) {
      const { pathname } = new URL(request.url);
      if (pathname === "/health") return new Response("ok\n", { headers: securityHeaders(null) });
      const ws = request.headers.get("upgrade")?.toLowerCase() === "websocket";
      const route = pathname === CONTROL_PATH || pathname.startsWith(DATA_PATH) || pathname.startsWith(DEVICE_PATH);
      if (route) return ws ? upgrade(request, srv, pathname) : new Response("this address takes a WebSocket\n", { status: 426, headers: securityHeaders(null) });
      if (options.files) return serveStatic(options.files, request, pathname);
      return new Response("not found\n", { status: 404, headers: securityHeaders(null) });
    },
    websocket: {
      maxPayloadLength: MAX_MESSAGE,
      backpressureLimit: 4 * MAX_LINE,
      idleTimeout: 120,
      open(ws) {
        opened(ws);
        if (ws.data.other) {
          joined.add(ws);
          joined.add(ws.data.other as Sock);
        }
      },
      message: received,
      drain: (ws) => drained(ws, l.highWater),
      close(ws, code, reason) {
        joined.delete(ws);
        closed(ws, code, reason);
      },
    },
  });
  options.note(`relay: listening on ${options.hostname}:${server.port}${options.files ? `, serving ${options.files}` : ""}`);

  return {
    port: server.port!,
    url: `${options.tls ? "wss" : "ws"}://${options.hostname.includes(":") ? `[${options.hostname}]` : options.hostname}:${server.port}`,
    /** Cores connected now, for tests and the log. */
    cores: () => [...cores.entries()].filter(([, c]) => c.control).map(([key]) => key),
    stop() {
      clearInterval(idle);
      server.stop(true);
    },
  };
}
