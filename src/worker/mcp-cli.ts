// `wisp mcp list | add | remove`: this computer's `[mcp.NAME]` servers from the shell, on the same
// code as the /mcp panel (kb/worker-mcp.md). Env and header values are never printed.
import { join } from "node:path";
import { clientFolder } from "../client/identity.ts";
import { readServers } from "./mcp-config.ts";
import { addServer, parseServer, removeServer } from "./mcp-edit.ts";

export const MCP_USAGE = `usage:
  wisp mcp list
  wisp mcp add NAME [--env KEY=value]... -- COMMAND [ARGS...]
  wisp mcp add NAME [--header "Name: value"]... URL
  wisp mcp remove NAME`;

export type McpIO = { out(line: string): void; folder?: string };

/** 0 done, 1 refused, 2 a wrong command. */
export function mcpCli(argv: string[], io: McpIO): number {
  const config = join(io.folder ?? clientFolder(), "config.toml");
  const [verb, ...rest] = argv;
  if (verb === "list" && !rest.length) return list(config, io);
  if (verb === "remove" && rest.length === 1) {
    const problem = removeServer(config, rest[0]!);
    io.out(problem ?? `removed ${rest[0]}`);
    return problem ? 1 : 0;
  }
  if (verb === "add" && rest.length >= 2) return add(config, rest, io);
  io.out(MCP_USAGE);
  return 2;
}

function list(config: string, io: McpIO): number {
  // `${VAR}` stays as written: an expanded one could be a secret.
  const raw = new Proxy({}, { get: (_, name) => `\${${String(name)}}` }) as Record<string, string>;
  const { specs, problems } = readServers([], config, raw);
  for (const p of problems) io.out(p);
  if (!specs.length) io.out(`none in ${config}`);
  for (const s of specs) {
    const t = s.transport;
    const what = t.type === "stdio" ? [t.command, ...t.args].join(" ") : t.url;
    const names = Object.keys(t.type === "stdio" ? t.env : t.headers);
    const hidden = names.length ? `   ${t.type === "stdio" ? "env" : "headers"} ${names.join(", ")}` : "";
    io.out(`${s.name}   ${what}${hidden}`);
  }
  return 0;
}

function add(config: string, argv: string[], io: McpIO): number {
  const [name, ...more] = argv;
  const extra: string[] = [];
  let line = "";
  for (let i = 0; i < more.length; i++) {
    const a = more[i]!;
    if ((a === "--env" || a === "--header") && i + 1 < more.length) extra.push(more[++i]!);
    else if (a === "--") {
      line = more
        .slice(i + 1)
        .map((w) => (/[\s"'\\]/.test(w) ? JSON.stringify(w) : w))
        .join(" ");
      break;
    } else if (!line && /^https?:\/\//.test(a)) line = a;
    else {
      io.out(MCP_USAGE);
      return 2;
    }
  }
  const def = parseServer(name!, line, extra);
  if (typeof def === "string") {
    io.out(`wisp mcp: ${def}`);
    return 1;
  }
  const problem = addServer(config, name!, def);
  if (problem) {
    io.out(`wisp mcp: ${problem}`);
    return 1;
  }
  io.out(`added ${name} to ${config}   a wisp lending a folder starts it at its next /mcp`);
  return 0;
}
