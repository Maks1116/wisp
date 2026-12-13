import { type KnownCore, readCores, withKept } from "../client/kept.ts";
import { generateKeyPair, type KeyPair, keyPairFrom } from "../wire/noise.ts";
import { deviceId } from "../wire/pairing.ts";
import type { Store } from "./store.ts";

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

export async function readStored(store: Store): Promise<{ cores: KnownCore[]; skipped: string[] }> {
  return readCores((await store.get<unknown>("cores")) ?? []);
}

/**
 * A core of the same name or key with something else is replaced only with `replace`, a pairing the
 * person asked for. Otherwise this throws why, judged against what is stored now.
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
