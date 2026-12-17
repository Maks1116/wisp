import { afterEach, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { MCP_LIMITS } from "../src/protocol.ts";
import { Lent } from "../src/worker/lent.ts";
import { blocksOf, McpConsent, McpHub } from "../src/worker/mcp.ts";
import { expand, readServers } from "../src/worker/mcp-config.ts";
import { realRoot } from "../src/worker/paths.ts";
import { DOT, mcpTestServer } from "./fixtures/mcp-server.ts";
import { until } from "./support/computers.ts";
import { tempDir } from "./support/harness.ts";

const SERVER = join(import.meta.dir, "fixtures", "mcp-server.ts");
const stdio = (env: Record<string, string> = {}) => ({ command: process.execPath, args: [SERVER], env });

/** `${NAME}` as `.mcp.json` writes it. */
const ref = (name: string) => `\${${name}}`;

const hubs: McpHub[] = [];
afterEach(async () => {
  for (const hub of hubs.splice(0)) await hub.stop();
});

function hubIn(dir: string, root: string, extra: Partial<ConstructorParameters<typeof McpHub>[0]> = {}) {
  const hub = new McpHub({
    lent: new Lent(root),
    config: join(dir, "config.toml"),
    consent: new McpConsent(join(dir, "mcp-on.json")),
    env: { PATH: process.env.PATH, HOME: dir },
    ...extra,
  });
  hubs.push(hub);
  return hub;
}

test("servers come from .mcp.json in each lent folder and [mcp] in this computer's wisp config, never Claude Code's files", () => {
  using dir = tempDir();
  const root = join(dir.path, "proj");
  mkdirSync(root);
  writeFileSync(
    join(root, ".mcp.json"),
    JSON.stringify({
      mcpServers: {
        db: { command: ref("TOOL:-dbtool"), args: ["--home", ref("HOME")], env: { KEY: ref("SECRET") } },
        web: { type: "http", url: "https://example.test/mcp", headers: { Authorization: `Bearer ${ref("TOKEN")}` } },
        wisp: { command: "x" },
        "bad name": { command: "x" },
        nothing: { args: [] },
      },
    }),
  );
  writeFileSync(
    join(dir.path, "config.toml"),
    '[mcp.db]\ncommand = "mine"\n[mcp.events]\ntype = "sse"\nurl = "http://127.0.0.1:1/sse"\n',
  );
  // Claude Code's own config, which must stay unread.
  writeFileSync(join(dir.path, ".claude.json"), JSON.stringify({ mcpServers: { secret: { command: "x" } } }));
  const env = { HOME: "/home/g", SECRET: "s3", TOKEN: "t" };
  const { specs, problems } = readServers([root], join(dir.path, "config.toml"), env);
  expect(specs.map((s) => [s.name, s.folder ?? "config", s.transport])).toEqual([
    ["db", "config", { type: "stdio", command: "mine", args: [], env: {} }],
    ["events", "config", { type: "sse", url: "http://127.0.0.1:1/sse", headers: {} }],
    ["web", root, { type: "http", url: "https://example.test/mcp", headers: { Authorization: "Bearer t" } }],
  ]);
  expect(problems.map((p) => p.split(": ").slice(1).join(": "))).toEqual([
    "db is named already",
    "wisp: a server name is letters, digits, - and _, not wisp",
    "bad name: a server name is letters, digits, - and _, not wisp",
    "nothing: command is needed",
  ]);
  expect(expand(`${ref("A")}-${ref("B:-b")}-${ref("C")}`, { A: "a" })).toBe("a-b-");
});

test("a folder's server is off until the person turns it on, and a changed definition is off again", async () => {
  using dir = tempDir();
  const root = realRoot(dir.path);
  const write = (extra: Record<string, string>) =>
    writeFileSync(join(root, ".mcp.json"), JSON.stringify({ mcpServers: { box: stdio(extra) } }));
  write({});
  const hub = hubIn(dir.path, root);
  const told: number[] = [];
  hub.onChange((tools) => told.push(tools.length));
  await hub.refresh();
  expect(hub.list()).toEqual([{ name: "box", folder: root, transport: "stdio", state: "off", tools: 0 }]);
  expect(hub.tools()).toEqual([]);
  await hub.turn("box", true);
  expect(hub.list()[0]).toMatchObject({ state: "on", tools: 5 });
  expect(told.at(-1)).toBe(5);

  // Remembered: a new hub on this computer starts it at once.
  const again = hubIn(dir.path, root);
  await again.refresh();
  expect(again.list()[0]!.state).toBe("on");
  await again.stop();
  write({ CHANGED: "1" });
  const changed = hubIn(dir.path, root);
  await changed.refresh();
  expect(changed.list()[0]!.state).toBe("off");
  await hub.turn("box", false);
  expect(hub.list()[0]).toMatchObject({ state: "off", tools: 0 });
});

test("a running server's tools are capped and cut, calls run in its folder, and pictures pass within the cap", async () => {
  using dir = tempDir();
  const root = realRoot(dir.path);
  writeFileSync(
    join(dir.path, "config.toml"),
    `[mcp.box]\ncommand = "${process.execPath}"\nargs = ["${SERVER}"]\nenv = { TOOLS = "40" }\n`,
  );
  const hub = hubIn(dir.path, root);
  await hub.refresh();
  const tools = hub.tools();
  expect(tools).toHaveLength(MCP_LIMITS.perServer);
  expect(tools.some((t) => t.name === "bad name!")).toBe(false);
  expect(tools[0]!.description).toHaveLength(MCP_LIMITS.description);
  expect(tools[0]!.inputSchema).toEqual({ type: "object", properties: { text: { type: "string", minLength: 1 } } });
  expect(tools.find((t) => t.name === "where")!.readOnly).toBe(true);
  await expect(hub.turn("box", false)).rejects.toThrow("is in this computer's wisp config");

  expect(await hub.call("box", "echo", { text: "hi" })).toEqual({
    ok: true,
    blocks: [{ type: "text", text: "echo: hi" }],
  });
  expect((await hub.call("box", "where", {})).blocks).toEqual([{ type: "text", text: root }]);
  expect((await hub.call("box", "dot", {})).blocks).toEqual([
    { type: "image", mime: "image/png", data: DOT },
    { type: "text", text: "a dot" },
  ]);
  const long = (await hub.call("box", "long", {})).blocks[0] as { text: string };
  expect(long.text).toEndWith(`[cut at ${MCP_LIMITS.result} characters]`);
  expect((await hub.call("box", "t35", {})).ok).toBe(false);
  expect((await hub.call("nobox", "echo", {})).blocks[0]).toMatchObject({
    text: "the MCP server nobox is not running on this computer",
  });
  expect(blocksOf([{ type: "image", mimeType: "image/svg+xml", data: "PHN2Zz4=" }])).toEqual([
    { type: "text", text: "[a picture too large to pass on]" },
  ]);
});

test("a server that dies is started once more, then left failed, and one that never answers fails in time", async () => {
  using dir = tempDir();
  const root = realRoot(dir.path);
  writeFileSync(join(dir.path, "config.toml"), `[mcp.box]\ncommand = "${process.execPath}"\nargs = ["${SERVER}"]\n`);
  const hub = hubIn(dir.path, root);
  await hub.refresh();
  // One that never answers, given half a second.
  mkdirSync(join(dir.path, "mute"));
  writeFileSync(join(dir.path, "mute", "config.toml"), '[mcp.mute]\ncommand = "sleep"\nargs = ["30"]\n');
  const mute = hubIn(join(dir.path, "mute"), root, { startMs: 500 });
  await mute.refresh();
  expect(mute.list()[0]).toMatchObject({ state: "failed", error: "it did not start within 1 s" });
  await hub.call("box", "die", {});
  await until(() => hub.list()[0]!.state === "on" && hub.tools().length === 5, 8000);
  await hub.call("box", "die", {});
  await until(() => hub.list()[0]!.state === "failed", 8000);
  expect(hub.list()[0]!.error).toBe("it stopped twice");
}, 20_000);

test("an HTTP server is reached by its url and headers", async () => {
  using dir = tempDir();
  const seen: (string | null)[] = [];
  const http = Bun.serve({
    port: 0,
    async fetch(request) {
      seen.push(request.headers.get("authorization"));
      const transport = new WebStandardStreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      await mcpTestServer(0).connect(transport);
      return transport.handleRequest(request);
    },
  });
  try {
    writeFileSync(
      join(dir.path, "config.toml"),
      `[mcp.remote]\ntype = "http"\nurl = "http://127.0.0.1:${http.port}/mcp"\nheaders = { Authorization = "Bearer \${TOKEN}" }\n`,
    );
    const hub = hubIn(dir.path, realRoot(dir.path), { env: { TOKEN: "abc" } });
    await hub.refresh();
    expect(hub.list()[0]).toMatchObject({ name: "remote", transport: "http", state: "on", tools: 5 });
    expect((await hub.call("remote", "echo", { text: "over http" })).blocks).toEqual([
      { type: "text", text: "echo: over http" },
    ]);
    expect(seen.every((h) => h === "Bearer abc")).toBe(true);
  } finally {
    http.stop(true);
  }
});
