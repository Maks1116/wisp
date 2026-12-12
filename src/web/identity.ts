import { deviceId } from "../wire/pairing.ts";
import { generateKeyPair, keyPairFrom, type KeyPair } from "../wire/noise.ts";
import { readCores, withKept, type KnownCore } from "../client/kept.ts";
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

/** The stored cores that can be read. One bad entry is skipped and never stops the page. */
export async function storedCores(store: Store): Promise<KnownCore[]> {
  return (await readStored(store)).cores;
}

/** The stored cores, and a line for each entry skipped. */
export async function readStored(store: Store): Promise<{ cores: KnownCore[]; skipped: string[] }> {
  return readCores((await store.get<unknown>("cores")) ?? []);
}

/**
 * Keeps a core. One of the same name or key with something else is replaced only with `replace`,
 * a pairing the person asked for. Otherwise it throws why, judged against what is stored now.
 */
export async function keepCore(store: Store, core: KnownCore, replace = false): Promise<KnownCore[]> {
  const cores = withKept(await storedCores(store), core, replace);
  await store.set("cores", cores);
  return cores;
}

export async function dropCore(store: Store, name: string): Promise<KnownCore[]> {
  const cores = (await storedCores(store)).filter((c) => c.name !== name);
  await store.set("cores", cores);
  return cores;
}
