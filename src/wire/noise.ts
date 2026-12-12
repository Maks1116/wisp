// Shared by the core and its clients, browser included: nothing Bun-only, nothing from src/core.
// Noise_XX_25519_ChaChaPoly_SHA256, as in the Noise Protocol Framework (revision 34). The state
// machine is here, the primitives are the audited noble packages.
import { chacha20poly1305 } from "@noble/ciphers/chacha.js";
import { x25519 } from "@noble/curves/ed25519.js";
import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";

export const PROTOCOL_NAME = "Noise_XX_25519_ChaChaPoly_SHA256";
/** The largest Noise message, ciphertext and tag included. */
export const MAX_MESSAGE = 65535;
const TAG = 16;
/** The largest payload one transport message carries. */
export const MAX_PAYLOAD = MAX_MESSAGE - TAG;
/**
 * Messages one direction may send before the channel must be dialled again. The spec forbids
 * nonce 2^64-1. This stops far below it, so a counter never comes near the end.
 */
export const MAX_NONCE = 2 ** 48;

export type KeyPair = { publicKey: Uint8Array; privateKey: Uint8Array };

export class NoiseError extends Error {}

export function generateKeyPair(): KeyPair {
  const privateKey = x25519.utils.randomSecretKey();
  return { privateKey, publicKey: x25519.getPublicKey(privateKey) };
}

export function keyPairFrom(privateKey: Uint8Array): KeyPair {
  return { privateKey, publicKey: x25519.getPublicKey(privateKey) };
}

const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

function hkdf(ck: Uint8Array, ikm: Uint8Array): [Uint8Array, Uint8Array] {
  const temp = hmac(sha256, ck, ikm);
  const one = hmac(sha256, temp, Uint8Array.of(1));
  const two = hmac(sha256, temp, concat(one, Uint8Array.of(2)));
  return [one, two];
}

/** One direction's key and counter. */
export class CipherState {
  private n = 0;
  constructor(private k?: Uint8Array) {}

  get hasKey(): boolean {
    return this.k !== undefined;
  }

  private nonce(): Uint8Array {
    if (this.n >= MAX_NONCE) throw new NoiseError("too many messages on one channel: dial again");
    const nonce = new Uint8Array(12);
    new DataView(nonce.buffer).setUint32(4, this.n >>> 0, true);
    new DataView(nonce.buffer).setUint32(8, Math.floor(this.n / 2 ** 32), true);
    return nonce;
  }

  /** Gives a fresh array on its own buffer, which a browser's `WebSocket.send` accepts as it is. */
  encrypt(ad: Uint8Array, plaintext: Uint8Array): Uint8Array<ArrayBuffer> {
    if (!this.k) return plaintext.slice();
    const out = chacha20poly1305(this.k, this.nonce(), ad).encrypt(plaintext);
    this.n++;
    return out;
  }

  decrypt(ad: Uint8Array, ciphertext: Uint8Array): Uint8Array {
    if (!this.k) return ciphertext;
    let out: Uint8Array;
    try {
      out = chacha20poly1305(this.k, this.nonce(), ad).decrypt(ciphertext);
    } catch {
      throw new NoiseError("a message failed its authentication");
    }
    this.n++;
    return out;
  }
}

class SymmetricState {
  h: Uint8Array;
  ck: Uint8Array;
  cipher = new CipherState();

  constructor(prologue: Uint8Array) {
    const name = new TextEncoder().encode(PROTOCOL_NAME);
    this.h = name.length <= 32 ? concat(name, new Uint8Array(32 - name.length)) : sha256(name);
    this.ck = this.h;
    this.mixHash(prologue);
  }

  mixHash(data: Uint8Array) {
    this.h = sha256(concat(this.h, data));
  }

  mixKey(ikm: Uint8Array) {
    const [ck, k] = hkdf(this.ck, ikm);
    this.ck = ck;
    this.cipher = new CipherState(k);
  }

  encryptAndHash(plaintext: Uint8Array): Uint8Array {
    const c = this.cipher.encrypt(this.h, plaintext);
    this.mixHash(c);
    return c;
  }

  decryptAndHash(ciphertext: Uint8Array): Uint8Array {
    const p = this.cipher.decrypt(this.h, ciphertext);
    this.mixHash(ciphertext);
    return p;
  }

  split(): [CipherState, CipherState] {
    const [one, two] = hkdf(this.ck, new Uint8Array(0));
    return [new CipherState(one), new CipherState(two)];
  }
}

type Token = "e" | "s" | "ee" | "es" | "se";
const XX: Token[][] = [["e"], ["e", "ee", "s", "es"], ["s", "se"]];

/**
 * The XX handshake from one side: three messages, initiator first. Both sides prove a static key,
 * and neither key travels in the clear. `ephemeral` is for test vectors only.
 */
export class Handshake {
  private readonly ss: SymmetricState;
  private e?: KeyPair;
  private re?: Uint8Array;
  private rs?: Uint8Array;
  private step = 0;

  constructor(
    readonly role: "initiator" | "responder",
    private readonly s: KeyPair,
    options: { prologue?: Uint8Array; ephemeral?: KeyPair } = {},
  ) {
    this.ss = new SymmetricState(options.prologue ?? new Uint8Array(0));
    this.e = options.ephemeral;
  }

  get done(): boolean {
    return this.step === XX.length;
  }

  /** Whose turn it is: true when this side writes the next message. */
  get writes(): boolean {
    return !this.done && (this.step % 2 === 0) === (this.role === "initiator");
  }

  /** The other side's static key, once its message carried it. */
  get remoteStatic(): Uint8Array | undefined {
    return this.rs;
  }

  /** The handshake hash: the same on both sides once done, and unique to this handshake. */
  get hash(): Uint8Array {
    return this.ss.h;
  }

  private dh(a: KeyPair | undefined, b: Uint8Array | undefined): Uint8Array {
    if (!a || !b) throw new NoiseError("a key is missing for this step");
    return x25519.getSharedSecret(a.privateKey, b);
  }

  private mix(token: Token) {
    const initiator = this.role === "initiator";
    if (token === "ee") this.ss.mixKey(this.dh(this.e, this.re));
    else if (token === "es") this.ss.mixKey(initiator ? this.dh(this.e, this.rs) : this.dh(this.s, this.re));
    else if (token === "se") this.ss.mixKey(initiator ? this.dh(this.s, this.re) : this.dh(this.e, this.rs));
  }

  write(payload: Uint8Array = new Uint8Array(0)): Uint8Array<ArrayBuffer> {
    if (!this.writes) throw new NoiseError("not this side's turn to write");
    const parts: Uint8Array[] = [];
    for (const token of XX[this.step]!) {
      if (token === "e") {
        this.e ??= generateKeyPair();
        parts.push(this.e.publicKey);
        this.ss.mixHash(this.e.publicKey);
      } else if (token === "s") parts.push(this.ss.encryptAndHash(this.s.publicKey));
      else this.mix(token);
    }
    parts.push(this.ss.encryptAndHash(payload));
    this.step++;
    const message = concat(...parts);
    if (message.length > MAX_MESSAGE) throw new NoiseError("a handshake message over 65535 bytes");
    return message;
  }

  read(message: Uint8Array): Uint8Array {
    if (this.done || this.writes) throw new NoiseError("not this side's turn to read");
    if (message.length > MAX_MESSAGE) throw new NoiseError("a handshake message over 65535 bytes");
    let at = 0;
    const take = (n: number) => {
      if (at + n > message.length) throw new NoiseError("a handshake message is too short");
      const part = message.subarray(at, at + n);
      at += n;
      return part;
    };
    for (const token of XX[this.step]!) {
      if (token === "e") {
        this.re = take(32).slice();
        this.ss.mixHash(this.re);
      } else if (token === "s") this.rs = this.ss.decryptAndHash(take(this.ss.cipher.hasKey ? 32 + TAG : 32)).slice();
      else this.mix(token);
    }
    const payload = this.ss.decryptAndHash(message.subarray(at));
    this.step++;
    return payload;
  }

  /** The two transport directions once done: what this side sends with, and what it reads with. */
  split(): { send: CipherState; receive: CipherState } {
    if (!this.done) throw new NoiseError("the handshake is not done");
    const [one, two] = this.ss.split();
    return this.role === "initiator" ? { send: one, receive: two } : { send: two, receive: one };
  }
}
