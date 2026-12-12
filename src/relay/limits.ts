import type { KeyPair } from "../wire/noise.ts";

/** What the relay lets anyone do. Generous by default: the owner has bandwidth, not patience for abuse. */
export type RelayLimits = {
  /** Open connections from one source address, and new ones per minute from it. */
  perAddress: number;
  perAddressPerMinute: number;
  /** Devices waiting for one core to pick them up, and data connections joined for one core. */
  pendingPerCore: number;
  dataPerCore: number;
  /** Bytes per second one core's data connections may move, both ways together. 0 is no limit. */
  bytesPerSecond: number;
  /** A joined pair with no frame either way for this long is closed. */
  idleMs: number;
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
  perAddress: 64,
  perAddressPerMinute: 240,
  pendingPerCore: 16,
  dataPerCore: 64,
  bytesPerSecond: 32 * 1024 * 1024,
  idleMs: 30 * 60_000,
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
