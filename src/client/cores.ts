import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { replaceFile } from "../durable.ts";
import { type KnownCore, readCores, withKept } from "./kept.ts";

export type { KnownCore } from "./kept.ts";

const file = (folder: string) => join(folder, "cores.json");

export function knownCores(folder: string): KnownCore[] {
  return storedCores(folder).cores;
}

/** The stored cores, and a line for each entry skipped: one bad entry never stops the client. */
export function storedCores(folder: string): { cores: KnownCore[]; skipped: string[] } {
  if (!existsSync(file(folder))) return { cores: [], skipped: [] };
  try {
    return readCores((JSON.parse(readFileSync(file(folder), "utf8")) as { cores?: unknown }).cores);
  } catch {
    return { cores: [], skipped: [`${file(folder)} is not readable, so no paired core was read`] };
  }
}

/** A file that cannot be read is not written over. */
function strict(folder: string): KnownCore[] {
  const { cores, skipped } = storedCores(folder);
  if (skipped.some((s) => s.includes("not readable")))
    throw new Error(`${file(folder)} is not readable: fix or remove it first`);
  return cores;
}

function save(folder: string, cores: KnownCore[]) {
  replaceFile(file(folder), `${JSON.stringify({ cores }, null, 2)}\n`);
}

/** One of the same name or key is replaced only with `replace`, a pairing the person asked for. */
export function rememberCore(folder: string, core: KnownCore, replace = false) {
  save(folder, withKept(strict(folder), core, replace));
}

/** False when there was none. */
export function forgetCore(folder: string, name: string): boolean {
  const cores = strict(folder);
  if (!cores.some((c) => c.name === name)) return false;
  save(
    folder,
    cores.filter((c) => c.name !== name),
  );
  return true;
}

export function coreName(addresses: string[], taken: string[]): string {
  let host = "core";
  try {
    host = new URL(addresses[0] ?? "").hostname.replace(/^\[|\]$/g, "") || host;
  } catch {}
  let name = host;
  for (let n = 2; taken.includes(name); n++) name = `${host}-${n}`;
  return name;
}
