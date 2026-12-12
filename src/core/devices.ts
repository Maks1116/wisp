import { closeSync, existsSync, fsyncSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import { fromHex, toHex } from "../wire/bytes.ts";
import { generateKeyPair, keyPairFrom, type KeyPair } from "../wire/noise.ts";
import { deviceId } from "../wire/pairing.ts";
import { cleanName } from "../wire/text.ts";

/** An approved device as the core stores it. `approver`: it may approve, reject and revoke others and make tickets. */
export type StoredDevice = { id: string; key: string; name: string; added: number; lastSeen?: number; approver: boolean };

/** A file the remote layer cannot use. The core runs on with the listener off and says why. */
export class StoreProblem extends Error {}

/**
 * Writes `text` to `path` readable by the owner alone, replacing the old file in one step that
 * survives a crash: a fresh temp file (a stale one is removed first), synced, renamed, and the
 * folder synced.
 */
export function writePrivate(path: string, text: string) {
  const temp = `${path}.tmp`;
  if (existsSync(temp)) unlinkSync(temp);
  const fd = openSync(temp, "wx", 0o600);
  try {
    writeSync(fd, text);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(temp, path);
  const dir = openSync(dirname(path), "r");
  try {
    fsyncSync(dir);
  } finally {
    closeSync(dir);
  }
}

/**
 * The core's static key pair, made on first use and kept in the data folder with mode 0600. A
 * device pins its public half at pairing, so a file that is there but unusable is never replaced:
 * the owner decides.
 */
export function coreKeyPair(data: string): KeyPair {
  const path = join(data, "core-key.json");
  if (!existsSync(path)) {
    const pair = generateKeyPair();
    writePrivate(path, JSON.stringify({ publicKey: toHex(pair.publicKey), privateKey: toHex(pair.privateKey) }) + "\n");
    return pair;
  }
  if (statSync(path).mode & 0o077) throw new StoreProblem(`${path} can be read by others: run chmod 600 ${path}`);
  let stored: unknown;
  try {
    stored = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new StoreProblem(`${path} is not JSON. Paired devices pin this key: restore it, or move it away to make a new one and pair them again`);
  }
  const secret = typeof (stored as { privateKey?: unknown })?.privateKey === "string" ? fromHex((stored as { privateKey: string }).privateKey) : undefined;
  if (!secret || secret.length !== 32) throw new StoreProblem(`${path} does not hold a key. Paired devices pin it: restore it, or move it away to make a new one and pair them again`);
  return keyPairFrom(secret);
}

/** The devices in `devices.json`, each checked, or a `StoreProblem` naming the first bad one. */
function readDevices(path: string): StoredDevice[] {
  if (!existsSync(path)) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new StoreProblem(`${path} is not JSON: fix it or move it away`);
  }
  const list = (parsed as { devices?: unknown })?.devices;
  if (!Array.isArray(list)) throw new StoreProblem(`${path} has no devices list: fix it or move it away`);
  return list.map((d: Record<string, unknown>, i) => {
    const key = typeof d?.key === "string" ? fromHex(d.key) : undefined;
    const ok =
      key?.length === 32 &&
      d.id === deviceId(key) &&
      cleanName(d.name) === d.name &&
      typeof d.added === "number" &&
      (d.lastSeen === undefined || typeof d.lastSeen === "number") &&
      typeof d.approver === "boolean";
    if (!ok) throw new StoreProblem(`${path}: device ${i + 1} is not valid: fix it or remove it`);
    return { id: d.id, key: d.key, name: d.name, added: d.added, ...(d.lastSeen !== undefined ? { lastSeen: d.lastSeen } : {}), approver: d.approver } as StoredDevice;
  });
}

/** The approved devices, in `devices.json` in the data folder, mode 0600. */
export class DeviceStore {
  private readonly path: string;
  private devices: StoredDevice[];

  constructor(data: string) {
    this.path = join(data, "devices.json");
    this.devices = readDevices(this.path);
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
