// The folders this computer added to what it lends, kept per core across restarts (kb/lent-folders.md).
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { replaceFile } from "../durable.ts";
import { FOLDERS_MAX } from "../protocol.ts";

const file = (folder: string) => join(folder, "lent.json");

function read(folder: string): Record<string, string[]> {
  if (!existsSync(file(folder))) return {};
  try {
    const all = JSON.parse(readFileSync(file(folder), "utf8")) as unknown;
    return typeof all === "object" && all !== null && !Array.isArray(all) ? (all as Record<string, string[]>) : {};
  } catch {
    return {};
  }
}

/** What was added for the core of key `core`, as stored: each is checked again when lent. */
export function storedLent(folder: string, core: string): string[] {
  const list = read(folder)[core];
  if (!Array.isArray(list)) return [];
  return list.filter((p): p is string => typeof p === "string").slice(0, FOLDERS_MAX);
}

export function keepLent(folder: string, core: string, added: string[]) {
  const all = read(folder);
  if (added.length) all[core] = added;
  else delete all[core];
  mkdirSync(folder, { recursive: true });
  replaceFile(file(folder), `${JSON.stringify(all, null, 2)}\n`);
}
