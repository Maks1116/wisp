import { afterEach, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { guard, guardOf, shownTool, workerAgents, workerDecision } from "../src/core/claude-worker.ts";
import { contentOf, workerMcpServers } from "../src/core/claude-worker-mcp.ts";
import type { DriverContext } from "../src/core/driver.ts";
import type { McpToolInfo } from "../src/protocol.ts";
import { fromHex } from "../src/wire/bytes.ts";
import { McpConsent, McpHub } from "../src/worker/mcp.ts";
import { DOT } from "./fixtures/mcp-server.ts";
import { ask, Rig, until } from "./support/computers.ts";
import { device } from "./support/remote.ts";

const SERVER = join(import.meta.dir, "fixtures", "mcp-server.ts");
let rig: Rig;
afterEach(() => rig.stop());

test("a guest's own MCP servers reach only sessions on that computer, and only that device turns them on", async () => {
  rig = new Rig();
  const owner = await rig.start();
  const conf = join(rig.dir.path, "nook-wisp");
  const nook = await rig.computer(owner, "nook", "own", {}, undefined, (lent) => {
    writeFileSync(
      join(lent.root, ".mcp.json"),
      JSON.stringify({ mcpServers: { box: { command: process.execPath, args: [SERVER] } } }),
    );
    return new McpHub({ lent, config: join(conf, "config.toml"), consent: new McpConsent(join(conf, "mcp-on.json")) });
  });
  const { session } = await ask(owner, { type: "create_session", cwd: nook.root, worker: "nook" });
  await ask(owner, { type: "agent_options", session: session.id });
  const worker = rig.fake.factory.drivers.at(-1)!.ctx.worker!;
  expect(worker.tools!()).toEqual([]);

  // The owner's own screen has no say over a guest's servers.
  await expect(ask(owner, { type: "worker_mcp", action: "on", server: "box" })).rejects.toThrow(
    "only a device that lends a folder now has MCP servers here",
  );
  const coreKey = fromHex((await ask(owner, { type: "core_info" })).remote.key)!;
  const guest = await device({ url: nook.url, coreKey }, nook.keys);
  rig.ends.push(() => guest.close());
  expect(await ask(guest, { type: "worker_mcp", action: "list" })).toEqual({
    type: "mcp_servers",
    servers: [{ name: "box", folder: nook.root, transport: "stdio", state: "off", tools: 0 }],
  });
  const on = await ask(guest, { type: "worker_mcp", action: "on", server: "box" });
  expect(on.servers[0]).toMatchObject({ state: "on", tools: 5 });
  await until(() => worker.tools!().length === 5);
  expect(worker.tools!().map((t) => t.name)).toEqual(["echo", "where", "dot", "long", "die"]);

  const r = await worker.call("mcp_call", { server: "box", tool: "dot", arguments: {} });
  expect(contentOf(r)).toEqual([
    { type: "image", data: DOT, mimeType: "image/png" },
    { type: "text", text: "a dot" },
  ]);
  // A session on the core's machine has no worker, so none of these tools.
  const local = await ask(owner, { type: "create_session", cwd: rig.dir.path });
  await ask(owner, { type: "agent_options", session: local.session.id });
  expect(rig.fake.factory.drivers.at(-1)!.ctx.worker).toBeUndefined();

  await ask(guest, { type: "worker_mcp", action: "off", server: "box" });
  await until(() => worker.tools!().length === 0);
});

const TOOLS: McpToolInfo[] = [
  {
    server: "db",
    name: "query",
    description: "Runs SQL",
    inputSchema: { type: "object", properties: { sql: { type: "string", pattern: "^select" } }, required: ["sql"] },
  },
  { server: "db", name: "tables", inputSchema: { type: "object" }, readOnly: true },
];

test("each server is offered as Claude Code names MCP tools, its schema as given, each call asked as run is", async () => {
  const calls: unknown[] = [];
  const worker: NonNullable<DriverContext["worker"]> = {
    name: "nook",
    os: "linux",
    scratch: "/tmp/none",
    reach: "own",
    tools: () => TOOLS,
    call: async (tool, input) => {
      calls.push({ tool, input });
      return { ok: true, text: "", data: JSON.stringify([{ type: "text", text: "3 rows" }]) };
    },
  };
  const servers = workerMcpServers(worker, TOOLS);
  expect(Object.keys(servers)).toEqual(["db"]);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await servers.db!.instance.connect(a);
  const client = new Client({ name: "t", version: "1" });
  await client.connect(b);
  const listed = await client.listTools();
  expect(listed.tools as unknown[]).toEqual([
    { name: "query", description: "Runs SQL", inputSchema: TOOLS[0]!.inputSchema },
    { name: "tables", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
  ]);
  expect(await client.callTool({ name: "query", arguments: { sql: "select 1" } })).toEqual({
    content: [{ type: "text", text: "3 rows" }],
  });
  expect(calls).toEqual([{ tool: "mcp_call", input: { server: "db", tool: "query", arguments: { sql: "select 1" } } }]);
  await client.close();

  expect(shownTool("mcp__db__query")).toBe("db: query");
  const mine = ["mcp__db__query", "mcp__db__tables"];
  expect(workerDecision("mcp__db__query", "default", mine)).toBe("ask");
  expect(workerDecision("mcp__db__tables", "plan", mine)).toBe("deny");
  expect(workerDecision("mcp__db__query", "bypassPermissions", mine)).toBe("allow");
  expect(workerDecision("mcp__other__x", "bypassPermissions", mine)).toBe("deny");
  const hook = (g: typeof guard) =>
    g({ hook_event_name: "PreToolUse", tool_name: "mcp__db__query" } as never, undefined, {} as never);
  expect(await hook(guardOf(mine))).toEqual({});
  expect(await hook(guard)).toMatchObject({ hookSpecificOutput: { permissionDecision: "deny" } });
  const agents = workerAgents(worker, "/w");
  expect(agents["general-purpose"]!.tools).toContain("mcp__db__query");
  expect(agents.Explore!.tools).not.toContain("mcp__db__tables");
});
