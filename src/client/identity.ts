import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, win32 } from "node:path";
import { fromHex, toHex } from "../wire/bytes.ts";
import { deviceId } from "../wire/pairing.ts";
import { createFile } from "../durable.ts";
import { generateKeyPair, keyPairFrom, type KeyPair } from "../wire/noise.ts";

/**
 * Where this client keeps what it owns: `$XDG_CONFIG_HOME/wisp`, as the UI's config file. On
 * Windows `%APPDATA%\wisp` unless XDG_CONFIG_HOME is set.
 */
export function clientFolder(env: Record<string, string | undefined> = process.env, platform: string = process.platform): string {
  if (platform === "win32" && !env.XDG_CONFIG_HOME) return win32.join(env.APPDATA || win32.join(env.USERPROFILE || homedir(), "AppData", "Roaming"), "wisp");
  return join(env.XDG_CONFIG_HOME || join(homedir(), ".config"), "wisp");
}

/**
 * This machine's device key pair, made on first use. The private key is in `device.key` as hex,
 * mode 0600, and is never printed. A file another user could read is refused rather than used.
 */
export function deviceKey(folder: string, platform: string = process.platform): KeyPair {
  const path = join(folder, "device.key");
  if (existsSync(path)) {
    // Windows has no such mode bits: there the key relies on the user profile's own protection.
    if (platform !== "win32" && (statSync(path).mode & 0o077) !== 0) throw new Error(`${path} can be read by others: chmod 600 it, or remove it to make a new key and pair again`);
    const key = fromHex(readFileSync(path, "utf8").trim());
    if (!key || key.length !== 32) throw new Error(`${path} is not a device key: remove it to make a new one and pair again`);
    return keyPairFrom(key);
  }
  const pair = generateKeyPair();
  createFile(path, toHex(pair.privateKey) + "\n");
  return pair;
}

/** The short id the core will know this device by. */
export const deviceIdOf = (pair: KeyPair) => deviceId(pair.publicKey);
