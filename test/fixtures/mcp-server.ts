// A tiny MCP server for the tests: over stdio when run, over HTTP through `mcpTestServer`.
// TOOLS: how many extra tools `t0`... it lists. It answers `echo`, `where` (its working folder),
// `dot` (a 1x1 PNG), `long` (more text than a result may carry) and `die` (it exits).
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";

export const DOT =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const object = (properties: Record<string, unknown> = {}) => ({ type: "object", properties });

export function mcpTestServer(extra = Number(process.env.TOOLS ?? 0)): Server {
  const server = new Server({ name: "test", version: "1" }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
      {
        name: "echo",
        description: `Says text back. ${"x".repeat(3000)}`,
        inputSchema: object({ text: { type: "string", minLength: 1 } }),
      },
      { name: "where", description: "Its folder", inputSchema: object(), annotations: { readOnlyHint: true } },
      { name: "dot", inputSchema: object() },
      { name: "long", inputSchema: object() },
      { name: "die", inputSchema: object() },
      { name: "bad name!", inputSchema: object() },
      ...Array.from({ length: extra }, (_, i) => ({ name: `t${i}`, inputSchema: object() })),
    ],
  }));
  server.setRequestHandler(CallToolRequestSchema, async (r) => {
    const args = (r.params.arguments ?? {}) as { text?: string };
    switch (r.params.name) {
      case "echo":
        return { content: [{ type: "text", text: `echo: ${args.text}` }] };
      case "where":
        return { content: [{ type: "text", text: process.cwd() }] };
      case "dot":
        return { content: [{ type: "image", data: DOT, mimeType: "image/png" }, { type: "text", text: "a dot" }] };
      case "long":
        return { content: [{ type: "text", text: "y".repeat(150_000) }] };
      case "die":
        process.exit(1);
    }
    return { content: [{ type: "text", text: "no such tool" }], isError: true };
  });
  return server;
}

if (import.meta.main) await mcpTestServer().connect(new StdioServerTransport());
