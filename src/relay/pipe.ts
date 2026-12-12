import type { ServerWebSocket } from "bun";

/** What every relay socket carries for joining and pacing. */
export type Paced = {
  /** The socket this one is joined to, once a core picked a device up. */
  other?: ServerWebSocket<Paced>;
  /** Reasons this socket is not read from now: the other side is full, or its core is over its rate. */
  holds: number;
  /** Waiting for this socket's buffer to drain before the other side is read again. */
  full: boolean;
  /** When a frame last went through, for the idle timeout. */
  last: number;
  /** Bytes forwarded from this socket. */
  bytes: number;
  /** The rate budget of the core this socket belongs to. */
  bucket?: Bucket;
  /** Set once the pair is being taken down, so each side is closed once. */
  closing?: boolean;
};

/** Bytes a core may move per second, with one second's worth as burst. Zero is no limit. */
export class Bucket {
  private tokens: number;
  private at = Date.now();

  constructor(private readonly rate: number) {
    this.tokens = rate;
  }

  /** Takes `n` bytes. Returns how long to wait before reading more, 0 when within the rate. */
  take(n: number): number {
    if (this.rate <= 0) return 0;
    const now = Date.now();
    this.tokens = Math.min(this.rate, this.tokens + ((now - this.at) / 1000) * this.rate);
    this.at = now;
    this.tokens -= n;
    return this.tokens >= 0 ? 0 : Math.ceil((-this.tokens / this.rate) * 1000);
  }
}

export function hold(ws: ServerWebSocket<Paced>) {
  if (ws.data.holds++ === 0) ws.pause();
}

export function release(ws: ServerWebSocket<Paced>) {
  if (ws.data.holds > 0 && --ws.data.holds === 0 && ws.readyState === 1) ws.resume();
}

/**
 * Copies one frame to the joined socket. The relay never drops a frame: when the receiving side
 * holds more than `highWater`, the sending side is no longer read until it drains, and a core over
 * its rate waits the same way. A send Bun refuses ends the pair.
 */
export function forward(from: ServerWebSocket<Paced>, frame: Uint8Array, highWater: number, end: (code: number, reason: string) => void) {
  const to = from.data.other;
  if (!to || to.readyState !== 1) return;
  if (to.send(frame) === 0) return end(4413, "more than the relay can hold for this connection");
  from.data.last = to.data.last = Date.now();
  from.data.bytes += frame.length;
  if (!to.data.full && to.getBufferedAmount() > highWater) {
    to.data.full = true;
    hold(from);
  }
  const wait = from.data.bucket?.take(frame.length) ?? 0;
  if (wait > 0) {
    hold(from);
    setTimeout(() => release(from), wait);
  }
}

/** The receiving side drained: read its partner again. */
export function drained(ws: ServerWebSocket<Paced>, highWater: number) {
  if (!ws.data.full || ws.getBufferedAmount() > highWater) return;
  ws.data.full = false;
  if (ws.data.other) release(ws.data.other);
}

/** A close code a relay may pass on: the other side's own when it is a valid one, else a plain close. */
export function passOn(code: number, reason: string): [number, string] {
  return code === 1000 || (code >= 3000 && code < 5000) ? [code, reason.slice(0, 120)] : [1000, "the other side closed"];
}
