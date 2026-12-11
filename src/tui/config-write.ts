import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export type Scalar = boolean | string | number;

const literal = (v: Scalar) => (typeof v === "string" ? JSON.stringify(v) : String(v));
const SIMPLE = String.raw`(true|false|-?\d+(\.\d+)?|"[^"\\]*"|'[^']*')`;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The line to add by hand when the file cannot be changed safely. */
export const lineToAdd = (table: string, key: string, value: Scalar) => `[${table}] ${key} = ${literal(value)}`;

/**
 * `text` with one key set in one table and nothing else touched: the value replaced in place,
 * else a line added after the table's last key, else the table added at the end. Undefined when
 * that cannot be done safely, checked by parsing both and comparing everything else.
 */
export function setKey(text: string, table: string, key: string, value: Scalar): string | undefined {
  let before: Record<string, unknown>;
  try {
    before = Bun.TOML.parse(text) as Record<string, unknown>;
  } catch {
    return undefined;
  }
  const lines = text.split("\n");
  const header = new RegExp(String.raw`^\s*\[\s*${escape(table)}\s*\]\s*(#.*)?$`);
  const anyHeader = /^\s*\[/;
  const keyLine = new RegExp(String.raw`^(\s*(${escape(key)}|"${escape(key)}")\s*=\s*)${SIMPLE}(\s*(#.*)?)$`);
  const starts = lines.flatMap((l, i) => (header.test(l) ? [i] : []));
  if (starts.length > 1) return undefined;
  let out: string[];
  if (!starts.length) {
    const set = [`[${table}]`, `${key} = ${literal(value)}`, ""];
    out = text.trim() ? [text.replace(/\n+$/, ""), "", ...set] : set;
  } else {
    const start = starts[0]!;
    let end = lines.findIndex((l, i) => i > start && anyHeader.test(l));
    if (end === -1) end = lines.length;
    const found = lines.flatMap((l, i) => (i > start && i < end && new RegExp(String.raw`^\s*("?)${escape(key)}\1\s*=`).test(l) ? [i] : []));
    if (found.length > 1) return undefined;
    out = [...lines];
    if (found.length) {
      const m = keyLine.exec(lines[found[0]!]!);
      if (!m) return undefined;
      out[found[0]!] = `${m[1]}${literal(value)}${m[5] ?? ""}`;
    } else {
      let last = start;
      for (let i = start + 1; i < end; i++) if (lines[i]!.trim() && !lines[i]!.trim().startsWith("#")) last = i;
      out.splice(last + 1, 0, `${key} = ${literal(value)}`);
    }
  }
  const result = out.join("\n");
  try {
    const after = Bun.TOML.parse(result) as Record<string, unknown>;
    const expected = structuredClone(before);
    let at: Record<string, unknown> = expected;
    for (const part of table.split(".")) {
      if (at[part] === undefined) at[part] = {};
      if (typeof at[part] !== "object" || at[part] === null || Array.isArray(at[part])) return undefined;
      at = at[part] as Record<string, unknown>;
    }
    at[key] = value;
    return Bun.deepEquals(after, expected) ? result : undefined;
  } catch {
    return undefined;
  }
}

/** Sets one key in the config file, creating it if missing. On failure says the line to add instead. */
export function writeSetting(path: string, table: string, key: string, value: Scalar): { ok: true } | { ok: false; line: string } {
  try {
    const text = existsSync(path) ? readFileSync(path, "utf8") : "";
    const next = setKey(text, table, key, value);
    if (next === undefined) return { ok: false, line: lineToAdd(table, key, value) };
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, next);
    return { ok: true };
  } catch {
    return { ok: false, line: lineToAdd(table, key, value) };
  }
}
