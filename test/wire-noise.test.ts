import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type CipherState, Handshake, keyPairFrom, MAX_NONCE, NoiseError } from "../src/wire/noise.ts";

type Vector = {
  source: string;
  protocol_name: string;
  init_prologue: string;
  init_static: string;
  init_ephemeral: string;
  resp_prologue: string;
  resp_static: string;
  resp_ephemeral: string;
  handshake_hash?: string;
  messages: { payload: string; ciphertext: string }[];
};

const hex = (s: string) => Uint8Array.from(Buffer.from(s, "hex"));
const toHex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const { vectors } = JSON.parse(
  readFileSync(join(import.meta.dir, "fixtures", "noise-xx-25519-chachapoly-sha256.json"), "utf8"),
) as { vectors: Vector[] };

test("the published test vectors for Noise_XX_25519_ChaChaPoly_SHA256 pass, byte for byte", () => {
  expect(vectors.map((v) => v.source)).toEqual(["cacophony", "snow"]);
  for (const v of vectors) {
    const initiator = new Handshake("initiator", keyPairFrom(hex(v.init_static)), {
      prologue: hex(v.init_prologue),
      ephemeral: keyPairFrom(hex(v.init_ephemeral)),
    });
    const responder = new Handshake("responder", keyPairFrom(hex(v.resp_static)), {
      prologue: hex(v.resp_prologue),
      ephemeral: keyPairFrom(hex(v.resp_ephemeral)),
    });
    let i: { send: CipherState; receive: CipherState } | undefined;
    let r: { send: CipherState; receive: CipherState } | undefined;
    v.messages.forEach((m, n) => {
      const fromInitiator = n % 2 === 0;
      if (n < 3) {
        const [writer, reader] = fromInitiator ? [initiator, responder] : [responder, initiator];
        const sent = writer.write(hex(m.payload));
        expect(toHex(sent)).toBe(m.ciphertext);
        expect(toHex(reader.read(sent))).toBe(m.payload);
        if (n === 2) {
          i = initiator.split();
          r = responder.split();
          if (v.handshake_hash) expect(toHex(initiator.hash)).toBe(v.handshake_hash);
          expect(toHex(initiator.hash)).toBe(toHex(responder.hash));
        }
        return;
      }
      const [writer, reader] = fromInitiator ? [i!, r!] : [r!, i!];
      const sent = writer.send.encrypt(new Uint8Array(0), hex(m.payload));
      expect(toHex(sent)).toBe(m.ciphertext);
      expect(toHex(reader.receive.decrypt(new Uint8Array(0), sent))).toBe(m.payload);
    });
    expect(toHex(initiator.remoteStatic!)).toBe(toHex(keyPairFrom(hex(v.resp_static)).publicKey));
    expect(toHex(responder.remoteStatic!)).toBe(toHex(keyPairFrom(hex(v.init_static)).publicKey));
  }
});

test("a changed byte fails authentication, and a counter at its limit refuses to go on", () => {
  const v = vectors[0]!;
  const initiator = new Handshake("initiator", keyPairFrom(hex(v.init_static)));
  const responder = new Handshake("responder", keyPairFrom(hex(v.resp_static)));
  responder.read(initiator.write());
  const second = responder.write();
  second[40]! ^= 1;
  expect(() => initiator.read(second)).toThrow(NoiseError);
  const a = new Handshake("initiator", keyPairFrom(hex(v.init_static)));
  const b = new Handshake("responder", keyPairFrom(hex(v.resp_static)));
  b.read(a.write());
  a.read(b.write());
  b.read(a.write());
  const { send } = a.split();
  (send as unknown as { n: number }).n = MAX_NONCE;
  expect(() => send.encrypt(new Uint8Array(0), new Uint8Array(1))).toThrow(NoiseError);
});

test("a counter past 2^32 is encoded as the spec says: four zero bytes, then 64 bits little endian", async () => {
  const { chacha20poly1305 } = await import("@noble/ciphers/chacha.js");
  const { CipherState } = await import("../src/wire/noise.ts");
  const key = new Uint8Array(32).fill(7);
  const n = 2 ** 32 + 5;
  const state = new CipherState(key);
  (state as unknown as { n: number }).n = n;
  const nonce = new Uint8Array(12);
  new DataView(nonce.buffer).setBigUint64(4, BigInt(n), true);
  const plain = new TextEncoder().encode("far along");
  expect(toHex(state.encrypt(new Uint8Array(0), plain))).toBe(
    toHex(chacha20poly1305(key, nonce, new Uint8Array(0)).encrypt(plain)),
  );
  expect((state as unknown as { n: number }).n).toBe(n + 1);
});
