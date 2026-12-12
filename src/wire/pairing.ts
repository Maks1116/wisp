// Shared by the core and its clients, browser included: what both sides derive for pairing.
import { sha256 } from "@noble/hashes/sha2.js";
import { fromBase64Url, toBase64Url, toHex } from "./bytes.ts";

/** A device's short id: the first 12 bytes of the SHA-256 of its static public key, in hex. */
export function deviceId(publicKey: Uint8Array): string {
  return toHex(sha256(publicKey).subarray(0, 12));
}

/** Bytes of each side's pairing nonce. */
export const NONCE = 32;

/** What the device sends first in code pairing: a hash that binds it to its nonce unseen. */
export function pairingCommit(deviceNonce: Uint8Array): Uint8Array {
  return sha256(concat(label("wisp pairing commit"), deviceNonce));
}

/**
 * Eight digits both sides show in code pairing, from the handshake hash and both nonces. The
 * device commits to its nonce before the core sends its own, then reveals it. A party in the
 * middle runs two handshakes and must make both codes agree. In the handshake it faces as the
 * core, the device commits first, so whatever the middle sends as the core's nonce cannot steer
 * a value it has not seen. In the one it faces as the device, it is bound by its commitment before
 * the real core's fresh nonce arrives. Either way one guess in 10^8. Without the commitment the
 * middle chooses the last handshake message and can try them until the codes agree.
 */
export function pairingCode(handshakeHash: Uint8Array, deviceNonce: Uint8Array, coreNonce: Uint8Array, digits = 8): string {
  const bytes = sha256(concat(label("wisp pairing code"), handshakeHash, deviceNonce, coreNonce));
  let n = 0;
  for (let i = 0; i < 6; i++) n = n * 256 + bytes[i]!;
  return String(n % 10 ** digits).padStart(digits, "0");
}

function label(text: string): Uint8Array {
  return new TextEncoder().encode(text + "\0");
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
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
