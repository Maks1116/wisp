// The MCP servers of the computer a worker runs on, as its person configured them (kb/worker-mcp.md):
// `.mcp.json` in each folder it lends, and `[mcp.NAME]` in this computer's own wisp config. Claude
// Code's own files (~/.claude.json, ~/.claude/) are never read.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type McpTransport =
  | { type: "stdio"; command: string; args: string[]; env: Record<string, string> }
  | { type: "http" | "sse"; url: string; headers: Record<string, string> };

/**
 * One server. `folder`: the lent folder whose `.mcp.json` names it, which is also its working
 * folder; absent for one of the wisp config, which runs in the first folder lent. `hash`: of its
 * definition as written, so a changed one needs a new yes.
 */
export type McpSpec = { name: string; folder?: string; hash: string; transport: McpTransport };

/** A server name as a tool name carries it: Claude Code names tools `mcp__<server>__<tool>`. */
export const MCP_NAME = /^[A-Za-z0-9_-]{1,40}$/;

/** `${VAR}` and `${VAR:-default}`, as Claude Code expands them in `.mcp.json`. */
export function expand(text: string, env: Record<string, string | undefined>): string {
  return text.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g, (_, name: string, fallback?: string) => {
    return env[name] ?? fallback ?? "";
  });
}

const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === "string");
const record = (v: unknown): v is Record<string, string> =>
  typeof v === "object" && v !== null && !Array.isArray(v) && Object.values(v).every((s) => typeof s === "string");

/** One definition, or why it cannot be used. */
export function specOf(
  name: string,
  raw: unknown,
  folder: string | undefined,
  env: Record<string, string | undefined>,
): McpSpec | string {
  if (!MCP_NAME.test(name) || name === "wisp") return `${name}: a server name is letters, digits, - and _, not wisp`;
  if (typeof raw !== "object" || raw === null) return `${name}: not a table`;
  const d = raw as Record<string, unknown>;
  const hash = createHash("sha256").update(JSON.stringify(d)).digest("hex");
  const at = folder ? { folder } : {};
  const x = (s: string) => expand(s, env);
  const type = d.type ?? (d.url !== undefined ? "http" : "stdio");
  if (type === "stdio") {
    if (typeof d.command !== "string" || d.command === "") return `${name}: command is needed`;
    if (d.args !== undefined && !strings(d.args)) return `${name}: args is a list of strings`;
    if (d.env !== undefined && !record(d.env)) return `${name}: env is a table of strings`;
    const vars = Object.fromEntries(Object.entries((d.env ?? {}) as Record<string, string>).map(([k, v]) => [k, x(v)]));
    return {
      name,
      ...at,
      hash,
      transport: { type, command: x(d.command), args: ((d.args ?? []) as string[]).map(x), env: vars },
    };
  }
  if (type === "http" || type === "sse") {
    if (typeof d.url !== "string") return `${name}: url is needed`;
    if (d.headers !== undefined && !record(d.headers)) return `${name}: headers is a table of strings`;
    const url = x(d.url);
    if (!/^https?:\/\//.test(url)) return `${name}: url must start with http:// or https://`;
    const headers = Object.fromEntries(
      Object.entries((d.headers ?? {}) as Record<string, string>).map(([k, v]) => [k, x(v)]),
    );
    return { name, ...at, hash, transport: { type, url, headers } };
  }
  return `${name}: type is stdio, http or sse`;
}

/** The servers of `.mcp.json` in each folder, then of the config's `[mcp]`. The first of a name wins. */
export function readServers(
  folders: readonly string[],
  configPath: string | undefined,
  env: Record<string, string | undefined> = process.env,
): { specs: McpSpec[]; problems: string[] } {
  const specs: McpSpec[] = [];
  const problems: string[] = [];
  const add = (name: string, raw: unknown, folder: string | undefined, where: string) => {
    const spec = specOf(name, raw, folder, env);
    if (typeof spec === "string") problems.push(`${where}: ${spec}`);
    else if (specs.some((s) => s.name === name)) problems.push(`${where}: ${name} is named already`);
    else specs.push(spec);
  };
  if (configPath && existsSync(configPath)) {
    try {
      const table = (Bun.TOML.parse(readFileSync(configPath, "utf8")) as { mcp?: unknown }).mcp;
      if (table !== undefined && (typeof table !== "object" || table === null))
        problems.push(`${configPath}: [mcp] is not a table`);
      for (const [name, raw] of Object.entries((table ?? {}) as Record<string, unknown>))
        add(name, raw, undefined, configPath);
    } catch (error) {
      problems.push(`${configPath}: ${(error as Error).message}`);
    }
  }
  for (const folder of folders) {
    const path = join(folder, ".mcp.json");
    if (!existsSync(path)) continue;
    try {
      const servers = (JSON.parse(readFileSync(path, "utf8")) as { mcpServers?: unknown }).mcpServers;
      if (typeof servers !== "object" || servers === null) throw new Error("mcpServers is not an object");
      for (const [name, raw] of Object.entries(servers)) add(name, raw, folder, path);
    } catch (error) {
      problems.push(`${path}: ${(error as Error).message}`);
    }
  }
  return { specs, problems };
}
