// Adding and removing `[mcp.NAME]` servers in this computer's wisp config, for /mcp and `wisp mcp`
// (kb/worker-mcp.md). Written with config-edit.ts, so comments and other tables stay as they are.
import { existsSync, readFileSync } from "node:fs";
import { type ConfigEdit, writeEdits } from "../config-edit.ts";
import { MCP_NAME, specOf } from "./mcp-config.ts";

/** One server as the config keeps it. */
export type McpDef =
  | { command: string; args: string[]; env: Record<string, string> }
  | { type: "http" | "sse"; url: string; headers: Record<string, string> };

const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;
const HEADER = /^[A-Za-z0-9-]+$/;

/** Words of a command line: spaces split, quotes keep, a backslash escapes. */
export function words(line: string): string[] {
  const out: string[] = [];
  let word = "";
  let quote = "";
  let any = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (c === "\\" && quote !== "'" && i + 1 < line.length) {
      word += line[++i];
      any = true;
    } else if (quote) {
      if (c === quote) quote = "";
      else word += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      any = true;
    } else if (/\s/.test(c)) {
      if (any) out.push(word);
      word = "";
      any = false;
    } else {
      word += c;
      any = true;
    }
  }
  if (any) out.push(word);
  return out;
}

/**
 * A server from what was typed: a command with its arguments, an `http(s)://` URL, or a pasted
 * Claude Code JSON object for one server. `extra`: `KEY=value` lines for a command, `Name: value`
 * for a URL.
 */
export function parseServer(name: string, line: string, extra: string[] = []): McpDef | string {
  const text = line.trim();
  if (!text) return "a command or a URL is needed";
  let def: McpDef;
  if (text.startsWith("{")) {
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return "that JSON does not parse";
    }
    const parsed = fromJson(raw);
    if (typeof parsed === "string") return parsed;
    def = parsed;
  } else if (/^https?:\/\//.test(text)) {
    def = { type: "http", url: text, headers: {} };
  } else {
    const [command, ...args] = words(text);
    if (!command) return "a command is needed";
    def = { command, args, env: {} };
  }
  for (const l of extra.map((e) => e.trim()).filter(Boolean)) {
    if ("command" in def) {
      const at = l.indexOf("=");
      const key = at > 0 ? l.slice(0, at).trim() : "";
      if (!ENV_KEY.test(key)) return `${l.slice(0, 40)}: a variable is KEY=value`;
      def.env[key] = l.slice(at + 1);
    } else {
      const at = l.indexOf(":");
      const key = at > 0 ? l.slice(0, at).trim() : "";
      if (!HEADER.test(key)) return `${l.slice(0, 40)}: a header is Name: value`;
      def.headers[key] = l.slice(at + 1).trim();
    }
  }
  const checked = specOf(name, def, undefined, {});
  return typeof checked === "string" ? checked : def;
}

/** `{"command", "args", "env"}` or `{"type", "url", "headers"}`, as Claude Code writes one server. */
function fromJson(raw: unknown): McpDef | string {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return "paste one server's JSON object";
  const d = raw as Record<string, unknown>;
  const table = (v: unknown) =>
    typeof v === "object" && v !== null && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, String(x)]))
      : {};
  if (typeof d.command === "string") {
    const args = Array.isArray(d.args) ? d.args.map(String) : [];
    return { command: d.command, args, env: table(d.env) };
  }
  if (typeof d.url === "string") {
    const type = d.type === "sse" ? "sse" : "http";
    return { type, url: d.url, headers: table(d.headers) };
  }
  return "the JSON needs a command or a url";
}

/** Why `name` cannot be a new server, given the names taken already. */
export function nameProblem(name: string, taken: readonly string[]): string | undefined {
  if (!MCP_NAME.test(name) || name === "wisp") return "a name is letters, digits, - and _";
  if (taken.includes(name)) return `${name} is named already`;
  return undefined;
}

/** The names under `[mcp]` in the config. */
export function configNames(path: string): string[] {
  if (!existsSync(path)) return [];
  try {
    const table = (Bun.TOML.parse(readFileSync(path, "utf8")) as { mcp?: unknown }).mcp;
    return typeof table === "object" && table !== null ? Object.keys(table) : [];
  } catch {
    return [];
  }
}

/** Writes `[mcp.NAME]`. Undefined when done, else why not. */
export function addServer(path: string, name: string, def: McpDef): string | undefined {
  const problem = nameProblem(name, configNames(path));
  if (problem) return problem;
  const t = `mcp.${name}`;
  const edits: ConfigEdit[] =
    "command" in def
      ? [
          { table: t, key: "command", value: def.command },
          ...(def.args.length ? [{ table: t, key: "args", value: def.args }] : []),
          ...Object.entries(def.env).map(([key, value]) => ({ table: `${t}.env`, key, value })),
        ]
      : [
          { table: t, key: "type", value: def.type },
          { table: t, key: "url", value: def.url },
          ...Object.entries(def.headers).map(([key, value]) => ({ table: `${t}.headers`, key, value })),
        ];
  const done = writeEdits(path, edits);
  return done.ok ? undefined : `could not write ${path} safely: add [${t}] by hand`;
}

/** Takes `[mcp.NAME]` and its env or headers out. Undefined when done, else why not. */
export function removeServer(path: string, name: string): string | undefined {
  if (!configNames(path).includes(name)) return `${name} is not in ${path}`;
  const t = `mcp.${name}`;
  const done = writeEdits(path, [
    { table: `${t}.env`, drop: true },
    { table: `${t}.headers`, drop: true },
    { table: t, drop: true },
  ]);
  return done.ok ? undefined : `could not write ${path} safely: remove [${t}] by hand`;
}
