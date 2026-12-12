import type { Server, ServerWebSocket } from "bun";
import { toHex } from "../wire/bytes.ts";
import { Gate } from "../wire/gate.ts";
import { MAX_MESSAGE } from "../wire/noise.ts";
import { CONTROL_PATH, DATA_PATH, DEVICE_PATH, RELAY_CLOSE } from "../wire/relay.ts";
import { Refusals, printable } from "../wire/text.ts";
import { controlChannels, type Conn, type CoreState, type Sock } from "./control.ts";
import { BACKPRESSURE_LIMIT, RELAY_LIMITS, limitsProblem, type RelayOptions } from "./limits.ts";
import { Bucket, drained, forward, hold, passOn, release, type Paced } from "./pipe.ts";
import { securityHeaders, serveStatic } from "./static.ts";

/** How long a peer has to answer a close before its socket is cut. */
const GRACE_MS = 2000;

export { RELAY_LIMITS, type RelayLimits, type RelayOptions } from "./limits.ts";

/** The relay: copies frames between a device and its core, and never reads them. */
export function startRelay(options: RelayOptions) {
  const l = { ...RELAY_LIMITS, ...options.limits };
  const problem = limitsProblem(l);
  if (problem) throw new Error(`relay limits: ${problem}`);
  const cores = new Map<string, CoreState>();
  const pending = new Map<string, Sock>();
  const gate = new Gate(l);
  const refusals = new Refusals(options.note);
  let shaking = 0;
  const coreOf = (key: string) => {
    let c = cores.get(key);
    if (!c) cores.set(key, (c = { pending: new Map(), reserved: 0, data: 0, bucket: new Bucket(l.bytesPerSecond) }));
    return c;
  };
  const tidy = (key: string) => {
    const c = cores.get(key);
    if (c && !c.control && !c.pending.size && !c.reserved && !c.data) cores.delete(key);
  };
  /** Every answer that is not a WebSocket carries the same headers as the static files. */
  const plain = (status: number, text: string) => new Response(`${text}\n`, { status, headers: securityHeaders(null) });

  /** Closes with a reason the peer can read, and cuts the socket if the peer has not let go after a grace. */
  function shut(ws: ServerWebSocket<Paced>, code: number, reason: string) {
    ws.close(code, reason);
    setTimeout(() => ws.readyState !== 3 && ws.terminate(), GRACE_MS).unref();
  }
  const control = controlChannels({ key: options.key, limits: l, allow: options.allow, cores, coreOf, refusals, shut, shaken: () => shaking-- });

  function addressOf(request: Request, srv: Server<Conn>): string {
    const seen = srv.requestIP(request)?.address ?? "unknown";
    if (!options.trustProxy) return seen;
    const forwarded = request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim();
    return forwarded && /^[0-9a-fA-F:.]{2,45}$/.test(forwarded) ? forwarded : seen;
  }

  const fresh = (kind: Conn["kind"], address: string, extra: Partial<Conn> = {}): Conn => ({ kind, address, charged: true, holds: 0, full: false, last: Date.now(), bytes: 0, ...extra });

  /**
   * Upgrades a WebSocket request. Caps are counted here, not at open, so a burst cannot overshoot
   * them, and given back when the upgrade fails.
   */
  function upgrade(request: Request, srv: Server<Conn>, path: string): Response | undefined {
    const address = addressOf(request, srv);
    const take = (data: Conn, undo?: () => void) => {
      if (srv.upgrade(request, { data })) return undefined;
      undo?.();
      return plain(400, "upgrade failed");
    };
    // A core's data connection names a secret, single-use id: already bounded per core, never charged to its address.
    const waiting = path.startsWith(DATA_PATH) ? pending.get(path.slice(DATA_PATH.length)) : undefined;
    if (waiting) return take(fresh("data", address, { charged: false, id: path.slice(DATA_PATH.length), core: waiting.data.core }));
    if (!gate.admit(address)) {
      refusals.log(address, `relay: refused ${printable(address)}: too many connections`);
      return plain(429, "too many connections, wait a minute");
    }
    const refuse = (close: { code: number; reason: string }) => take(fresh("refuse", address, { refuse: close }));
    if (path.startsWith(DATA_PATH)) return refuse(RELAY_CLOSE.notPickedUp);
    if (path === CONTROL_PATH) {
      if (shaking >= l.handshakes) return refuse(RELAY_CLOSE.tooMany);
      shaking++;
      return take(fresh("control", address), () => shaking--);
    }
    const key = path.slice(DEVICE_PATH.length);
    const c = cores.get(key);
    // An unknown key and one whose core is away get the same answer: nothing about the past.
    if (!c?.control) return refuse(RELAY_CLOSE.notConnected);
    const waitingNow = c.pending.size + c.reserved;
    if (waitingNow >= l.pendingPerCore || waitingNow + c.data >= l.dataPerCore) return refuse(RELAY_CLOSE.tooMany);
    c.reserved++;
    return take(fresh("device", address, { core: key }), () => c.reserved--);
  }

  function opened(ws: Sock) {
    const d = ws.data;
    if (d.charged) gate.opened(d.address);
    if (d.kind === "refuse") return shut(ws, d.refuse!.code, d.refuse!.reason);
    if (d.kind === "control") return control.opened(ws);
    if (d.kind === "device") {
      const c = coreOf(d.core!);
      c.reserved--;
      if (!c.control) return shut(ws, RELAY_CLOSE.notConnected.code, RELAY_CLOSE.notConnected.reason);
      d.id = toHex(crypto.getRandomValues(new Uint8Array(16)));
      d.early = [];
      d.earlyBytes = 0;
      d.bucket = c.bucket;
      pending.set(d.id, ws);
      c.pending.set(d.id, ws);
      d.timer = setTimeout(() => shut(ws, RELAY_CLOSE.notPickedUp.code, RELAY_CLOSE.notPickedUp.reason), l.pickupMs);
      return control.notify(c.control, ws);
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

  function received(ws: Sock, message: string | Buffer) {
    const d = ws.data;
    if (typeof message === "string") return shut(ws, 1003, "binary frames only");
    const frame = new Uint8Array(message);
    if (d.kind === "control") return control.frame(ws, frame);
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
    if (d.charged) gate.closed(d.address);
    clearTimeout(d.timer);
    if (d.kind === "control") {
      control.closed(ws, code, reason);
      if (d.core) tidy(d.core);
      return;
    }
    if (d.kind === "device" && d.id && pending.get(d.id) === ws) {
      pending.delete(d.id);
      cores.get(d.core!)?.pending.delete(d.id);
    }
    const other = d.other;
    if (other) {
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
    }
    if (d.core) tidy(d.core);
  }

  const joined = new Set<Sock>();
  const idle = setInterval(() => {
    const now = Date.now();
    for (const ws of joined) if (now - ws.data.last > l.idleMs) endPair(ws, RELAY_CLOSE.idle.code, RELAY_CLOSE.idle.reason);
  }, Math.max(50, Math.min(l.idleMs / 4, 5000)));
  const keepalive = setInterval(control.tick, l.keepaliveMs);

  const server = Bun.serve<Conn>({
    hostname: options.hostname,
    port: options.port,
    ...(options.tls ? { tls: { cert: Bun.file(options.tls.cert), key: Bun.file(options.tls.key) } } : {}),
    fetch(request, srv) {
      const { pathname } = new URL(request.url);
      if (pathname === "/health") return plain(200, "ok");
      const ws = request.headers.get("upgrade")?.toLowerCase() === "websocket";
      const route = pathname === CONTROL_PATH || pathname.startsWith(DATA_PATH) || pathname.startsWith(DEVICE_PATH);
      if (route) return ws ? upgrade(request, srv, pathname) : plain(426, "this address takes a WebSocket");
      if (options.files) return serveStatic(options.files, request, pathname);
      return plain(404, "not found");
    },
    websocket: {
      maxPayloadLength: MAX_MESSAGE,
      backpressureLimit: BACKPRESSURE_LIMIT,
      // Bun pings a socket idle this long and closes it when nothing came back after as long again,
      // so a dead device or data socket goes within about `silenceMs`. A live browser answers pings
      // by itself: an open page is never cut by this.
      idleTimeout: Math.max(1, Math.round(l.silenceMs / 2000)),
      sendPings: true,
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
      clearInterval(keepalive);
      server.stop(true);
    },
  };
}
