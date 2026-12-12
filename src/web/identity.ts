import { deviceId } from "../wire/pairing.ts";
import { generateKeyPair, keyPairFrom, type KeyPair } from "../wire/noise.ts";
import type { KnownCore } from "../client/cores.ts";
import type { Store } from "./store.ts";

/**
 * This browser's device key, made on first use. The raw private key is kept in the store, because
 * the Noise code does its X25519 in JavaScript and cannot use a non-extractable WebCrypto key.
 */
export async function deviceKeyPair(store: Store): Promise<KeyPair> {
  const kept = await store.get<Uint8Array>("device");
  if (kept instanceof Uint8Array && kept.length === 32) return keyPairFrom(kept);
  const made = generateKeyPair();
  await store.set("device", made.privateKey);
  return made;
}

export const shortId = (pair: KeyPair) => deviceId(pair.publicKey);

export async function storedCores(store: Store): Promise<KnownCore[]> {
  return (await store.get<KnownCore[]>("cores")) ?? [];
}

/** Keeps a core, replacing one of the same name or key. */
export async function keepCore(store: Store, core: KnownCore): Promise<KnownCore[]> {
  const cores = [...(await storedCores(store)).filter((c) => c.name !== core.name && c.key !== core.key), core];
  await store.set("cores", cores);
  return cores;
}

export async function dropCore(store: Store, name: string): Promise<KnownCore[]> {
  const cores = (await storedCores(store)).filter((c) => c.name !== name);
  await store.set("cores", cores);
  return cores;
}
