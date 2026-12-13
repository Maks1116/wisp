import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { createFile } from "../durable.ts";
import { fromHex, toHex } from "../wire/bytes.ts";
import { generateKeyPair, type KeyPair, keyPairFrom } from "../wire/noise.ts";

/** Made on first start with mode 0600. A file that is unusable or readable by others is never replaced. */
export function relayKey(dir: string): KeyPair {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, "relay-key.json");
  if (existsSync(path)) {
    if (statSync(path).mode & 0o077) throw new Error(`${path} can be read by others: run chmod 600 ${path}`);
    let secret: Uint8Array | undefined;
    try {
      const stored = JSON.parse(readFileSync(path, "utf8")) as { privateKey?: unknown };
      secret = typeof stored.privateKey === "string" ? fromHex(stored.privateKey) : undefined;
    } catch {
      secret = undefined;
    }
    if (secret?.length !== 32) throw new Error(`${path} does not hold a key: restore it or move it away`);
    return keyPairFrom(secret);
  }
  const pair = generateKeyPair();
  const stored = { publicKey: toHex(pair.publicKey), privateKey: toHex(pair.privateKey) };
  createFile(path, `${JSON.stringify(stored)}\n`);
  return pair;
}
