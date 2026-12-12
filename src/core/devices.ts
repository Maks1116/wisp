import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fromHex, toHex } from "../wire/bytes.ts";
import { generateKeyPair, keyPairFrom, type KeyPair } from "../wire/noise.ts";
import { deviceId } from "../wire/pairing.ts";

/** An approved device as the core stores it. `approver`: it may approve, reject and revoke others and make tickets. */
export type StoredDevice = { id: string; key: string; name: string; added: number; lastSeen?: number; approver: boolean };

/** Writes `text` to `path` readable by the owner alone, replacing the old file in one step. */
function writePrivate(path: string, text: string) {
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, text, { mode: 0o600 });
  renameSync(temp, path);
}

/**
 * The core's static key pair, made on first use and kept in the data folder with mode 0600. A
 * device pins its public half at pairing.
 */
export function coreKeyPair(data: string): KeyPair {
  const path = join(data, "core-key.json");
  if (existsSync(path)) {
    const stored = JSON.parse(readFileSync(path, "utf8")) as { privateKey?: string };
    const secret = stored.privateKey ? fromHex(stored.privateKey) : undefined;
    if (!secret || secret.length !== 32) throw new Error(`${path} does not hold a key: move it away to make a new one`);
    return keyPairFrom(secret);
  }
  const pair = generateKeyPair();
  writePrivate(path, JSON.stringify({ publicKey: toHex(pair.publicKey), privateKey: toHex(pair.privateKey) }) + "\n");
  return pair;
}

/** The approved devices, in `devices.json` in the data folder, mode 0600. */
export class DeviceStore {
  private readonly path: string;
  private devices: StoredDevice[];

  constructor(data: string) {
    this.path = join(data, "devices.json");
    this.devices = existsSync(this.path) ? (JSON.parse(readFileSync(this.path, "utf8")) as { devices: StoredDevice[] }).devices : [];
  }

  list(): StoredDevice[] {
    return this.devices.map((d) => ({ ...d }));
  }

  byKey(key: Uint8Array): StoredDevice | undefined {
    const hex = toHex(key);
    return this.devices.find((d) => d.key === hex);
  }

  byId(id: string): StoredDevice | undefined {
    return this.devices.find((d) => d.id === id);
  }

  /** Approves a key, or renames and re-flags it when already known. */
  add(key: Uint8Array, name: string, approver: boolean): StoredDevice {
    const known = this.byKey(key);
    if (known) {
      Object.assign(known, { name, approver });
      this.save();
      return { ...known };
    }
    const device: StoredDevice = { id: deviceId(key), key: toHex(key), name, added: Date.now(), approver };
    this.devices.push(device);
    this.save();
    return { ...device };
  }

  update(id: string, change: { name?: string; approver?: boolean; lastSeen?: number }): StoredDevice | undefined {
    const device = this.byId(id);
    if (!device) return undefined;
    Object.assign(device, change);
    this.save();
    return { ...device };
  }

  remove(id: string): boolean {
    const before = this.devices.length;
    this.devices = this.devices.filter((d) => d.id !== id);
    if (this.devices.length === before) return false;
    this.save();
    return true;
  }

  private save() {
    writePrivate(this.path, JSON.stringify({ devices: this.devices }, null, 1) + "\n");
  }
}
