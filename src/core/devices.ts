import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { createFile, replaceFile } from "../durable.ts";
import { fromHex, toHex } from "../wire/bytes.ts";
import { generateKeyPair, keyPairFrom, type KeyPair } from "../wire/noise.ts";
import { deviceId } from "../wire/pairing.ts";
import { cleanName } from "../wire/text.ts";
import type { PushKinds } from "../protocol.ts";

/** An approved device as the core stores it. `approver`: it may approve, reject and revoke others and make tickets. */
/** `worker`: it may run tools for worker sessions, stored only when true. */
export type StoredDevice = { id: string; key: string; name: string; added: number; lastSeen?: number; approver: boolean; worker?: true; offered?: true; reach?: "own" };

/** A Web Push subscription of a device: where to post, and the keys its pushes are sealed to. */
export type PushSub = { endpoint: string; p256dh: string; auth: string; added: number };
/** A device's push state, stored with it and never listed to anyone else. */
export type DevicePush = { subs: PushSub[]; kinds?: Partial<PushKinds> };

/** What is stored per device: its record, and its push state apart from what `list` shows. */
type Stored = StoredDevice & { push?: DevicePush };

/** A push state read from the file, or undefined when it is not one: it is then dropped, not fatal. */
function readPush(value: unknown): DevicePush | undefined {
  const p = value as DevicePush | undefined;
  if (!p || !Array.isArray(p.subs)) return undefined;
  const subs = p.subs.filter((s) => typeof s?.endpoint === "string" && typeof s.p256dh === "string" && typeof s.auth === "string" && typeof s.added === "number");
  const kinds = p.kinds && typeof p.kinds === "object" ? Object.fromEntries(Object.entries(p.kinds).filter(([, v]) => typeof v === "boolean")) : undefined;
  return { subs, ...(kinds ? { kinds } : {}) };
}

/** A file the remote layer cannot use. The core runs on with the listener off and says why. */
export class StoreProblem extends Error {}

/**
 * The core's static key pair, made on first use and kept in the data folder with mode 0600. A
 * device pins its public half at pairing, so a file that is there but unusable is never replaced:
 * the owner decides.
 */
export function coreKeyPair(data: string): KeyPair {
  const path = join(data, "core-key.json");
  if (!existsSync(path)) {
    const pair = generateKeyPair();
    createFile(path, JSON.stringify({ publicKey: toHex(pair.publicKey), privateKey: toHex(pair.privateKey) }) + "\n");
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
function readDevices(path: string): Stored[] {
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
      typeof d.approver === "boolean" &&
      (d.worker === undefined || d.worker === true) &&
      (d.offered === undefined || d.offered === true) &&
      (d.reach === undefined || d.reach === "own");
    if (!ok) throw new StoreProblem(`${path}: device ${i + 1} is not valid: fix it or remove it`);
    const push = readPush(d.push);
    return { id: d.id, key: d.key, name: d.name, added: d.added, ...(d.lastSeen !== undefined ? { lastSeen: d.lastSeen } : {}), approver: d.approver, ...(d.worker ? { worker: true } : {}), ...(d.offered ? { offered: true } : {}), ...(d.reach === "own" ? { reach: "own" } : {}), ...(push ? { push } : {}) } as Stored;
  });
}

/** A device's record without its push state, which only the push code and the device itself see. */
function bare({ push: _, ...device }: Stored): StoredDevice {
  return device;
}

/** The approved devices, in `devices.json` in the data folder, mode 0600. */
export class DeviceStore {
  private readonly path: string;
  private devices: Stored[];

  constructor(data: string) {
    this.path = join(data, "devices.json");
    this.devices = readDevices(this.path);
  }

  list(): StoredDevice[] {
    return this.devices.map(bare);
  }

  byKey(key: Uint8Array): StoredDevice | undefined {
    const hex = toHex(key);
    const d = this.devices.find((d) => d.key === hex);
    return d && bare(d);
  }

  byId(id: string): StoredDevice | undefined {
    const d = this.devices.find((d) => d.id === id);
    return d && bare(d);
  }

  /** A device's push state: empty when it has none, undefined when there is no such device. */
  push(id: string): DevicePush | undefined {
    const d = this.devices.find((d) => d.id === id);
    return d && structuredClone(d.push ?? { subs: [] });
  }

  /** Devices with at least one push subscription. */
  pushing(): { id: string; push: DevicePush }[] {
    return this.devices.filter((d) => d.push?.subs.length).map((d) => ({ id: d.id, push: structuredClone(d.push!) }));
  }

  setPush(id: string, push: DevicePush): boolean {
    const d = this.devices.find((d) => d.id === id);
    if (!d) return false;
    d.push = push;
    this.save();
    return true;
  }

  /**
   * Approves a key. A key already known is left as it is, name and flag included: those change
   * only through `update`, so no approval can demote or rename a paired device.
   */
  add(key: Uint8Array, name: string, approver: boolean, worker = false, reach: "all" | "own" = "all"): StoredDevice {
    const hex = toHex(key);
    const known = this.devices.find((d) => d.key === hex);
    if (known) return bare(known);
    const device: StoredDevice = { id: deviceId(key), key: toHex(key), name, added: Date.now(), approver, ...(worker ? { worker: true as const } : {}), ...(reach === "own" ? { reach: "own" as const } : {}) };
    this.devices.push(device);
    this.save();
    return { ...device };
  }

  update(id: string, change: { name?: string; approver?: boolean; worker?: boolean; offered?: true; reach?: "all" | "own"; lastSeen?: number }): StoredDevice | undefined {
    const device = this.devices.find((d) => d.id === id);
    if (!device) return undefined;
    const { worker, reach, ...rest } = change;
    Object.assign(device, rest);
    if (reach === "own") device.reach = "own";
    else if (reach === "all") delete device.reach;
    if (worker === true) device.worker = true;
    else if (worker === false) delete device.worker;
    this.save();
    return bare(device);
  }

  remove(id: string): boolean {
    const before = this.devices.length;
    this.devices = this.devices.filter((d) => d.id !== id);
    if (this.devices.length === before) return false;
    this.save();
    return true;
  }

  private save() {
    replaceFile(this.path, JSON.stringify({ devices: this.devices }, null, 1) + "\n");
  }
}
