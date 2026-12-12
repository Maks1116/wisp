import { MAX_LINE } from "../protocol.ts";
import type { KeyPair } from "../wire/noise.ts";
import { KEEPALIVE_MS, SILENCE_MS } from "../wire/relay.ts";

/** Bytes Bun holds for one socket before it drops a send: `highWater` must stay well below it. */
export const BACKPRESSURE_LIMIT = 4 * MAX_LINE;

/** What the relay lets anyone do. Generous by default: the owner has bandwidth, not patience for abuse. */
export type RelayLimits = {
  /**
   * Open connections from one network (an IPv4 address, an IPv6 /64), new ones a minute from it,
   * and new ones a minute in all. A core's data connections are not counted: they need a secret
   * id and are bounded per core.
   */
  perAddress: number;
  perAddressPerMinute: number;
  perMinute: number;
  /** Devices waiting for one core to pick them up, and data connections joined for one core. */
  pendingPerCore: number;
  dataPerCore: number;
  /** Bytes per second one core's data connections may move, both ways together. 0 is no limit. */
  bytesPerSecond: number;
  /** A joined pair with no frame either way for this long is closed. Clients ping every 30 s. */
  idleMs: number;
  /** Pings on a core's control channel, and the silence after which it is cut. */
  keepaliveMs: number;
  silenceMs: number;
  /** Time a core has to pick up a waiting device. */
  pickupMs: number;
  /** Time a core has to finish its control handshake, and control handshakes under way at once. */
  handshakeMs: number;
  handshakes: number;
  /** Bytes a device may send before its core picked it up. */
  earlyBytes: number;
  /** Bytes one socket may hold before its partner is no longer read. */
  highWater: number;
};

export const RELAY_LIMITS: RelayLimits = {
  perAddress: 32,
  perAddressPerMinute: 240,
  perMinute: 6000,
  pendingPerCore: 16,
  dataPerCore: 64,
  bytesPerSecond: 32 * 1024 * 1024,
  idleMs: 30 * 60_000,
  keepaliveMs: KEEPALIVE_MS,
  silenceMs: SILENCE_MS,
  pickupMs: 10_000,
  handshakeMs: 10_000,
  handshakes: 64,
  earlyBytes: 64 * 1024,
  highWater: 1024 * 1024,
};

export type RelayOptions = {
  hostname: string;
  port: number;
  key: KeyPair;
  note(line: string): void;
  limits?: Partial<RelayLimits>;
  /** The web client's files, served from `/`. */
  files?: string;
  /** Core keys in hex that may connect. Anyone when left out. */
  allow?: Set<string>;
  /** Take the client's address from the last `X-Forwarded-For` entry, as a reverse proxy in front sets it. */
  trustProxy?: boolean;
  tls?: { cert: string; key: string };
  /** For tests: every frame the relay forwards. */
  tap?(frame: Uint8Array): void;
};

/** Why `limits` cannot work together, or undefined. */
export function limitsProblem(l: RelayLimits): string | undefined {
  if (l.highWater >= BACKPRESSURE_LIMIT / 2) return `highWater must stay under ${BACKPRESSURE_LIMIT / 2}, half of what Bun holds before it drops a frame`;
  if (l.pendingPerCore > l.dataPerCore) return "pendingPerCore must not exceed dataPerCore";
  if (l.perAddressPerMinute > l.perMinute) return "perAddressPerMinute must not exceed perMinute";
  if (l.keepaliveMs * 2 > l.silenceMs) return "silenceMs must be at least twice keepaliveMs";
  if (l.earlyBytes > l.highWater) return "earlyBytes must not exceed highWater";
  return undefined;
}
