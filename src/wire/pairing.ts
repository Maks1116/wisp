// Shared by the core and its clients, browser included: what both sides derive for pairing.
import { sha256 } from "@noble/hashes/sha2.js";
import { fromBase64Url, toBase64Url, toHex } from "./bytes.ts";

/** A device's short id: the first 12 bytes of the SHA-256 of its static public key, in hex. */
export function deviceId(publicKey: Uint8Array): string {
  return toHex(sha256(publicKey).subarray(0, 12));
}

/**
 * Six digits both sides show after the handshake, from its hash. Equal codes mean no one stood in
 * the middle: a third party would have had to make two handshakes with the same hash.
 */
export function pairingCode(handshakeHash: Uint8Array): string {
  const bytes = sha256(new Uint8Array([...new TextEncoder().encode("wisp pairing code\0"), ...handshakeHash]));
  const n = ((bytes[0]! << 24) | (bytes[1]! << 16) | (bytes[2]! << 8) | bytes[3]!) >>> 0;
  return String(n % 1_000_000).padStart(6, "0");
}

/**
 * A ticket lets one device pair once, without comparing codes: the core's key to pin, where to
 * reach it, and a secret. `id` names the ticket so a wrong secret burns the right one.
 */
export type Ticket = { id: Uint8Array; secret: Uint8Array; coreKey: Uint8Array; addresses: string[] };

const PREFIX = "wisp1:";
const ID = 8;
const SECRET = 16;
const KEY = 32;

/** One line for a link or a QR code: `wisp1:` then base64url of id, secret, key, then each address with its length. */
export function encodeTicket(ticket: Ticket): string {
  const addresses = ticket.addresses.map((a) => new TextEncoder().encode(a));
  if (addresses.some((a) => a.length > 255)) throw new Error("an address in a ticket is at most 255 bytes");
  const parts = [ticket.id, ticket.secret, ticket.coreKey, ...addresses.flatMap((a) => [Uint8Array.of(a.length), a])];
  const bytes = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    bytes.set(p, at);
    at += p.length;
  }
  return PREFIX + toBase64Url(bytes);
}

/** The ticket in `text`, or undefined when it is not one this version reads. */
export function decodeTicket(text: string): Ticket | undefined {
  if (!text.startsWith(PREFIX)) return undefined;
  const bytes = fromBase64Url(text.slice(PREFIX.length).trim());
  if (!bytes || bytes.length < ID + SECRET + KEY) return undefined;
  const addresses: string[] = [];
  let at = ID + SECRET + KEY;
  while (at < bytes.length) {
    const length = bytes[at]!;
    if (at + 1 + length > bytes.length) return undefined;
    addresses.push(new TextDecoder().decode(bytes.subarray(at + 1, at + 1 + length)));
    at += 1 + length;
  }
  return { id: bytes.slice(0, ID), secret: bytes.slice(ID, ID + SECRET), coreKey: bytes.slice(ID + SECRET, ID + SECRET + KEY), addresses };
}
