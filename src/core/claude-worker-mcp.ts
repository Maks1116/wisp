// The MCP servers of the computer a worker session runs on, offered to its agent as Claude Code
// names MCP tools, `mcp__<server>__<tool>`, each call run there (kb/worker-mcp.md).
import type { McpSdkServerConfigWithInstance } from "@anthropic-ai/claude-agent-sdk";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import type { McpToolInfo } from "../protocol.ts";
import type { DriverContext } from "./driver.ts";
import { workImage } from "./workers.ts";

type Worker = NonNullable<DriverContext["worker"]>;
type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

/** A little over the core's own wait for a worker's answer. */
const CALL_MS = 125_000;

/** The tool names of `tools`, as the agent sees them. */
export const mcpNames = (tools: McpToolInfo[]) => tools.map((t) => `mcp__${t.server}__${t.name}`);

/** What a worker sent back for a call: its text and pictures, each checked again here. */
export function contentOf(r: { ok: boolean; text: string; data?: string }): Content[] {
  let blocks: unknown;
  try {
    blocks = JSON.parse(r.data ?? "");
  } catch {}
  const out: Content[] = [];
  for (const b of Array.isArray(blocks) ? blocks : []) {
    const block = b as { type?: unknown; text?: unknown };
    if (block.type === "text" && typeof block.text === "string")
      out.push({ type: "text", text: block.text.slice(0, 100_000) });
    const image = block.type === "image" ? workImage(b) : undefined;
    if (image) out.push({ type: "image", data: image.data, mimeType: image.mime });
  }
  return out.length ? out : [{ type: "text", text: r.text || "(no output)" }];
}

/** One SDK server per MCP server of the worker, its tools listed with their own JSON Schema. */
export function workerMcpServers(worker: Worker, tools: McpToolInfo[]): Record<string, McpSdkServerConfigWithInstance> {
  const servers: Record<string, McpSdkServerConfigWithInstance> = {};
  for (const server of new Set(tools.map((t) => t.server))) {
    const own = tools.filter((t) => t.server === server);
    const instance = new McpServer({ name: server, version: "1" }, { capabilities: { tools: {} } });
    // The low-level handlers: the schemas pass through as the server gave them, not through zod.
    instance.server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: own.map((t) => ({
        name: t.name,
        ...(t.description ? { description: t.description } : {}),
        inputSchema: t.inputSchema as { type: "object" },
        ...(t.readOnly ? { annotations: { readOnlyHint: true } } : {}),
      })),
    }));
    instance.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const r = await worker.call("mcp_call", {
        server,
        tool: request.params.name,
        arguments: request.params.arguments ?? {},
      });
      return { content: contentOf(r), ...(r.ok ? {} : { isError: true }) };
    });
    servers[server] = { type: "sdk", name: server, instance, timeout: CALL_MS };
  }
  return servers;
}
