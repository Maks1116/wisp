import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** A core this device paired with: the key it pinned then, and where to reach it. */
export type KnownCore = { name: string; key: string; addresses: string[]; added: number };

const file = (folder: string) => join(folder, "cores.json");

/** The cores this device knows, in the order they were paired. */
export function knownCores(folder: string): KnownCore[] {
  if (!existsSync(file(folder))) return [];
  const parsed = JSON.parse(readFileSync(file(folder), "utf8")) as { cores?: KnownCore[] };
  return Array.isArray(parsed.cores) ? parsed.cores : [];
}

function save(folder: string, cores: KnownCore[]) {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const temp = `${file(folder)}.${process.pid}`;
  writeFileSync(temp, JSON.stringify({ cores }, null, 2) + "\n", { mode: 0o600 });
  chmodSync(temp, 0o600);
  renameSync(temp, file(folder));
}

/** Keeps a core under its name, replacing one of the same name or the same key. */
export function rememberCore(folder: string, core: KnownCore) {
  save(folder, [...knownCores(folder).filter((c) => c.name !== core.name && c.key !== core.key), core]);
}

/** Forgets a core by name. False when there was none. */
export function forgetCore(folder: string, name: string): boolean {
  const cores = knownCores(folder);
  if (!cores.some((c) => c.name === name)) return false;
  save(folder, cores.filter((c) => c.name !== name));
  return true;
}

/** A name for a core from where it was reached: its host, else a number. */
export function coreName(addresses: string[], taken: string[]): string {
  let host = "core";
  try {
    host = new URL(addresses[0] ?? "").hostname.replace(/^\[|\]$/g, "") || host;
  } catch {}
  let name = host;
  for (let n = 2; taken.includes(name); n++) name = `${host}-${n}`;
  return name;
}
