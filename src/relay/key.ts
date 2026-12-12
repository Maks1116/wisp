import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeSync } from "node:fs";
import { join } from "node:path";
import { fromHex, toHex } from "../wire/bytes.ts";
import { generateKeyPair, keyPairFrom, type KeyPair } from "../wire/noise.ts";

/**
 * The relay's static key, made on first start in `dir` with mode 0600 and kept: the only state the
 * relay holds on disk. A file that is there but unusable, or readable by others, stops the relay
 * with a message, and is never replaced.
 */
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
    if (!secret || secret.length !== 32) throw new Error(`${path} does not hold a key: restore it or move it away`);
    return keyPairFrom(secret);
  }
  const pair = generateKeyPair();
  const temp = `${path}.tmp`;
  if (existsSync(temp)) unlinkSync(temp);
  const fd = openSync(temp, "wx", 0o600);
  try {
    writeSync(fd, JSON.stringify({ publicKey: toHex(pair.publicKey), privateKey: toHex(pair.privateKey) }) + "\n");
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(temp, path);
  return pair;
}
