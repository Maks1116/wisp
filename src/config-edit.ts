import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import type { ConfigEdit } from "./protocol.ts";

// Shared by the core and its clients, like protocol.ts: edits the config file keeping the owner's
// comments and order. The core uses it for `set_config`, a client on the core's machine may too.

export type { ConfigEdit };
export type Scalar = boolean | string | number;
export type Value = Scalar | string[];

const literal = (v: Value): string => (Array.isArray(v) ? `[${v.map(literal).join(", ")}]` : typeof v === "string" ? JSON.stringify(v) : String(v));
const STRING = String.raw`("[^"\\]*"|'[^']*')`;
const SIMPLE = String.raw`(true|false|-?\d+(\.\d+)?|${STRING}|\[\s*(${STRING}(\s*,\s*${STRING})*\s*,?)?\s*\])`;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** What to do by hand when the file cannot be changed safely. */
export function byHand(edit: ConfigEdit): string {
  if ("drop" in edit) return `remove the [${edit.table}] table`;
  if ("unset" in edit) return `remove ${edit.key} from [${edit.table}]`;
  return `[${edit.table}] ${edit.key} = ${literal(edit.value)}`;
}

/**
 * `text` with one edit and nothing else touched: a value replaced in place keeping its comment, a
 * key added after its table's last key, a table added after its siblings or at the end, a line or
 * a table taken out. Undefined when that cannot be done safely, checked by parsing both.
 */
export function applyEdit(text: string, edit: ConfigEdit): string | undefined {
  let before: Record<string, unknown>;
  try {
    before = Bun.TOML.parse(text) as Record<string, unknown>;
  } catch {
    return undefined;
  }
  const out = lines(text, edit);
  if (out === undefined) return undefined;
  const result = out.join("\n");
  try {
    const expected = structuredClone(before);
    let at: Record<string, unknown> = expected;
    const path = edit.table.split(".");
    const last = "drop" in edit ? path.pop()! : undefined;
    for (const part of path) {
      if (at[part] === undefined) at[part] = {};
      if (typeof at[part] !== "object" || at[part] === null || Array.isArray(at[part])) return undefined;
      at = at[part] as Record<string, unknown>;
    }
    if (last !== undefined) delete at[last];
    else if ("unset" in edit) delete at[edit.key];
    else if ("value" in edit) at[edit.key] = edit.value;
    // A table emptied by a removal disappears when it had no header of its own: compare without empties.
    return Bun.deepEquals(prune(Bun.TOML.parse(result)), prune(expected), true) ? result : undefined;
  } catch {
    return undefined;
  }
}

/** The value with tables that hold nothing taken out, at any depth. */
function prune(value: unknown): unknown {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value)) {
    const kept = prune(inner);
    if (typeof kept === "object" && kept !== null && !Array.isArray(kept) && !Object.keys(kept).length) continue;
    out[key] = kept;
  }
  return out;
}

function lines(text: string, edit: ConfigEdit): string[] | undefined {
  const all = text.split("\n");
  const header = (name: string) => new RegExp(String.raw`^\s*\[\s*${escape(name)}\s*\]\s*(#.*)?$`);
  const starts = all.flatMap((l, i) => (header(edit.table).test(l) ? [i] : []));
  if (starts.length > 1) return undefined;
  const endOf = (start: number) => {
    const end = all.findIndex((l, i) => i > start && /^\s*\[/.test(l));
    return end === -1 ? all.length : end;
  };
  if (!starts.length) {
    if (!("value" in edit)) return all;
    const block = [`[${edit.table}]`, `${edit.key} = ${literal(edit.value)}`];
    const parent = edit.table.includes(".") ? edit.table.slice(0, edit.table.lastIndexOf(".") + 1) : undefined;
    const siblings = parent ? all.flatMap((l, i) => (new RegExp(String.raw`^\s*\[\s*${escape(parent)}[^.\]]+\s*\]`).test(l) ? [i] : [])) : [];
    if (siblings.length) {
      const after = lastContent(all, siblings.at(-1)!, endOf(siblings.at(-1)!));
      return [...all.slice(0, after + 1), "", ...block, ...all.slice(after + 1)];
    }
    return text.trim() ? [text.replace(/\n+$/, ""), "", ...block, ""] : [...block, ""];
  }
  const start = starts[0]!;
  const end = endOf(start);
  if ("drop" in edit) {
    let to = lastContent(all, start, end) + 1;
    let from = start;
    if (to < all.length - 1 && !all[to]!.trim()) to++;
    else if (start > 0 && !all[start - 1]!.trim()) from--;
    return [...all.slice(0, from), ...all.slice(to)];
  }
  const found = all.flatMap((l, i) => (i > start && i < end && new RegExp(String.raw`^\s*("?)${escape(edit.key)}\1\s*=`).test(l) ? [i] : []));
  if (found.length > 1) return undefined;
  if (found.length) {
    const m = new RegExp(String.raw`^(\s*("?)${escape(edit.key)}\2\s*=\s*)${SIMPLE}(\s*(#.*)?)$`).exec(all[found[0]!]!);
    if (!m) return undefined;
    if ("unset" in edit) return all.filter((_, i) => i !== found[0]);
    if (!("value" in edit)) return undefined;
    return all.map((l, i) => (i === found[0] ? `${m[1]}${literal(edit.value)}${m.at(-2) ?? ""}` : l));
  }
  if (!("value" in edit)) return all;
  const at = lastContent(all, start, end);
  return [...all.slice(0, at + 1), `${edit.key} = ${literal(edit.value)}`, ...all.slice(at + 1)];
}

/** The last line of a table that is neither blank nor a comment, else its header. */
function lastContent(all: string[], start: number, end: number): number {
  let last = start;
  for (let i = start + 1; i < end; i++) if (all[i]!.trim() && !all[i]!.trim().startsWith("#")) last = i;
  return last;
}

/** Applies the edits in order to the config file, all or none, creating the file if missing. */
export function writeEdits(path: string, edits: ConfigEdit[]): { ok: true } | { ok: false; byHand: string[] } {
  const failed = { ok: false as const, byHand: edits.map(byHand) };
  try {
    let text: string | undefined = existsSync(path) ? readFileSync(path, "utf8") : "";
    for (const edit of edits) text = text === undefined ? undefined : applyEdit(text, edit);
    if (text === undefined) return failed;
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
    return { ok: true };
  } catch {
    return failed;
  }
}
