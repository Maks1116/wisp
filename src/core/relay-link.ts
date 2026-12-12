import { NoiseError, Handshake, type CipherState, type KeyPair } from "../wire/noise.ts";
import { CONNECT_MS, type DeviceNotice, CONTROL_PATH, DATA_PATH, KEEPALIVE_MS, RELAY_CLOSE, RELAY_PROLOGUE, SILENCE_MS, type RelayNotice } from "../wire/relay.ts";
import { printable } from "../wire/text.ts";
import { WINDOW, type Channel, type FrameSocket } from "./channel.ts";

/** Waits between reconnects to the relay: doubling from `minMs` to `maxMs`, with jitter. */
export type Backoff = { minMs: number; maxMs: number };
export const BACKOFF: Backoff = { minMs: 500, maxMs: 30_000 };
const EMPTY = new Uint8Array(0);

/**
 * The core's side of a relay: one control connection that proves the core's key with a Noise XX
 * handshake under the relay prologue, then a fresh data connection for each device the relay says
 * waits. Each data connection is handed to `open` as a channel, exactly like a direct one.
 */
export function relayLink(options: {
  url: string;
  key: KeyPair;
  note(line: string): void;
  /** The link came up or went down, so what `connected()` and `problem()` answer changed. */
  changed?(): void;
  open(sock: FrameSocket, address: string): Channel | undefined;
  backoff?: Backoff;
  /** Tests only: shorter keepalives, silence and connect deadline than `KEEPALIVE_MS` and the rest. */
  timing?: { keepaliveMs: number; silenceMs: number; connectMs: number };
}) {
  const timing = options.timing ?? { keepaliveMs: KEEPALIVE_MS, silenceMs: SILENCE_MS, connectMs: CONNECT_MS };
  const base = options.url.replace(/\/+$/, "");
  const backoff = options.backoff ?? BACKOFF;
  let wait = backoff.minMs;
  let control: WebSocket | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let connected = false;
  let problem: string | undefined;
  let stopped = false;
  const data = new Set<WebSocket>();

  function connect() {
    if (stopped) return;
    const ws = new WebSocket(base + CONTROL_PATH);
    ws.binaryType = "arraybuffer";
    control = ws;
    const hs = new Handshake("initiator", options.key, { prologue: RELAY_PROLOGUE });
    let receive: CipherState | undefined;
    let heard = Date.now();
    // A socket that never opens or never finishes the handshake, as after sleep or a network
    // change, is cut: the close then schedules the next try.
    const cut = (why: string) => {
      problem = why;
      ws.terminate();
    };
    const deadline = setTimeout(() => cut("the relay did not answer in time"), timing.connectMs);
    // Each side pings every keepalive and gives up after the silence: a dead socket can look open.
    let alive: ReturnType<typeof setInterval> | undefined;
    ws.onopen = () => ws.send(hs.write());
    ws.onmessage = (event) => {
      if (typeof event.data === "string") return ws.close(4000, "binary frames only");
      const frame = new Uint8Array(event.data as ArrayBuffer);
      heard = Date.now();
      try {
        if (!receive) {
          if (hs.read(frame).length) throw new NoiseError("the relay sent a handshake payload");
          ws.send(hs.write());
          const split = hs.split();
          receive = split.receive;
          clearTimeout(deadline);
          const ping = new TextEncoder().encode(JSON.stringify({ type: "ping" } satisfies RelayNotice));
          alive = setInterval(() => {
            if (Date.now() - heard > timing.silenceMs) return cut("the relay went silent");
            ws.send(split.send.encrypt(EMPTY, ping));
          }, timing.keepaliveMs);
          connected = true;
          problem = undefined;
          wait = backoff.minMs;
          options.note(`relay: connected to ${base}`);
          options.changed?.();
          return;
        }
        const notice = JSON.parse(new TextDecoder().decode(receive.decrypt(EMPTY, frame))) as RelayNotice;
        if (notice.type === "device" && /^[0-9a-f]{32}$/.test(notice.id)) pickUp(notice);
      } catch (error) {
        problem = error instanceof NoiseError ? error.message : "the relay sent a bad message";
        ws.close(4000, "bad message");
      }
    };
    ws.onclose = (event) => {
      clearTimeout(deadline);
      clearInterval(alive);
      if (control !== ws) return;
      control = undefined;
      if (connected) options.note(`relay: lost ${base}: ${printable(problem ?? (event.reason || event.code))}`);
      connected = false;
      if (event.code === RELAY_CLOSE.notAllowed.code || event.code === RELAY_CLOSE.replaced.code) {
        problem = event.reason;
        wait = backoff.maxMs;
      } else if (!problem && event.code !== 1000) problem = event.reason || "the relay cannot be reached";
      schedule();
      options.changed?.();
    };
  }

  function schedule() {
    if (stopped || timer) return;
    const delay = Math.round(wait * (0.75 + Math.random() / 2));
    wait = Math.min(wait * 2, backoff.maxMs);
    timer = setTimeout(() => {
      timer = undefined;
      connect();
    }, delay);
    (timer as { unref?(): void }).unref?.();
  }

  /** A device waits under `id`: a data connection of its own, then the same channel as a direct one. */
  function pickUp(notice: DeviceNotice) {
    const ws = new WebSocket(base + DATA_PATH + notice.id);
    ws.binaryType = "arraybuffer";
    data.add(ws);
    let channel: Channel | undefined;
    let poll: ReturnType<typeof setInterval> | undefined;
    const sock: FrameSocket = {
      send(frame) {
        ws.send(frame);
        return true;
      },
      buffered: () => ws.bufferedAmount,
      // A client may close only with 1000 or 3000 to 4999.
      close: (code, reason) => ws.close(code === 1000 || (code >= 3000 && code < 5000) ? code : 4000 + (code % 1000), reason),
      terminate: () => ws.terminate(),
    };
    ws.onopen = () => {
      // The relay's word only: anything but an IP address is taken as unknown.
      channel = options.open(sock, `relay:${/^[0-9a-fA-F:.]{2,45}$/.test(notice.address) ? notice.address : "unknown"}`);
      // A client WebSocket has no drain event: the channel is offered more as its buffer empties.
      poll = setInterval(() => {
        if (ws.bufferedAmount < WINDOW) channel?.drain();
      }, 20);
    };
    ws.onmessage = (event) => channel?.frame(typeof event.data === "string" ? event.data : new Uint8Array(event.data as ArrayBuffer));
    ws.onclose = () => {
      clearInterval(poll);
      data.delete(ws);
      channel?.closed();
    };
  }

  connect();
  return {
    connected: () => connected,
    problem: () => problem,
    stop() {
      stopped = true;
      clearTimeout(timer);
      control?.close(1000, "the core stops");
      for (const ws of data) ws.close(1000, "the core stops");
    },
  };
}
