import { existsSync, lstatSync } from "node:fs";
import { join } from "node:path";

/** Names Windows keeps for devices, with or without an extension. */
const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9]|conin\$|conout\$)(\..*)?$/i;
const MAX_NAME = 120;

/**
 * A name another computer chose, made safe as one entry of a folder on any system: no separator,
 * no control character, none of the characters Windows refuses, no trailing dot or space, not `.`
 * or `..`, not a device name. Empty becomes `fallback`.
 */
export function safeName(raw: string, fallback = "file"): string {
  let name = [...raw]
    .map((c) => (c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127 || '<>:"/\\|?*'.includes(c) ? "_" : c))
    .join("")
    .replace(/[. ]+$/, "")
    .trim();
  if (name === "" || /^\.+$/.test(name)) name = fallback;
  if (RESERVED.test(name)) name = `_${name}`;
  if (name.length > MAX_NAME) {
    const dot = name.lastIndexOf(".");
    const ext = dot > 0 && name.length - dot <= 16 ? name.slice(dot) : "";
    name = name.slice(0, MAX_NAME - ext.length) + ext;
  }
  return name;
}

/** Whether something, a link included, already has this path. */
export function taken(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return existsSync(path);
  }
}

/** `name` in `dir`, or `name (2)`, `name (3)` and on, the first that nothing has. */
export function freeName(dir: string, name: string, used: (path: string) => boolean = taken): string {
  if (!used(join(dir, name))) return name;
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  for (let n = 2; ; n++) {
    const next = `${stem} (${n})${ext}`;
    if (!used(join(dir, next))) return next;
  }
}

/** `4.2 MB`: decimal units, as a file manager shows them. */
export function sizeText(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  const units = ["kB", "MB", "GB", "TB"];
  let value = bytes / 1000;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit++;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}
