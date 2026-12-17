// This computer's own MCP servers, run here for the sessions that run here (kb/worker-mcp.md).
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { ToolListChangedNotificationSchema } from "@modelcontextprotocol/sdk/types.js";
import { clientFolder } from "../client/identity.ts";
import { MAX_IMAGE_BYTES, MCP_LIMITS, type McpServerInfo, type McpToolInfo } from "../protocol.ts";
import type { Lent } from "./lent.ts";
import { type McpSpec, readServers } from "./mcp-config.ts";

export const START_MS = 30_000;
/** Under the core's own wait for a call, so the answer still reaches it. */
const CALL_MS = 110_000;
const PICTURES = ["image/png", "image/jpeg", "image/gif", "image/webp"];

/** A tool result as the core passes it on: text, and pictures within the cap. */
export type McpBlock = { type: "text"; text: string } | { type: "image"; mime: string; data: string };

type Running = {
  spec: McpSpec;
  state: McpServerInfo["state"];
  tools: McpToolInfo[];
  error?: string;
  client?: Client;
  /** Restarts after a crash: one. */
  restarts: number;
  stopping?: boolean;
};

/**
 * Which servers from a folder's `.mcp.json` the person here turned on, by folder, name and the
 * hash of the definition. Kept in this computer's wisp folder.
 */
export class McpConsent {
  constructor(private readonly path: string | undefined) {}

  private read(): string[] {
    if (!this.path || !existsSync(this.path)) return [];
    try {
      const on = (JSON.parse(readFileSync(this.path, "utf8")) as { on?: unknown }).on;
      return Array.isArray(on) ? on.filter((k): k is string => typeof k === "string") : [];
    } catch {
      return [];
    }
  }

  private key(spec: McpSpec): string {
    return createHash("sha256").update(`${spec.folder}\0${spec.name}\0${spec.hash}`).digest("hex");
  }

  has(spec: McpSpec): boolean {
    return this.read().includes(this.key(spec));
  }

  set(spec: McpSpec, on: boolean) {
    if (!this.path) return;
    const kept = this.read().filter((k) => k !== this.key(spec));
    mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, `${JSON.stringify({ on: on ? [...kept, this.key(spec)] : kept })}\n`, { mode: 0o600 });
    renameSync(tmp, this.path);
  }
}

export type McpHubOptions = {
  lent: Lent;
  /** This computer's wisp config, for `[mcp]`. */
  config?: string;
  consent: McpConsent;
  env?: Record<string, string | undefined>;
  startMs?: number;
  note?(line: string): void;
};

/** The hub of this computer, reading its wisp folder: `[mcp]` in config.toml, and what was turned on. */
export function hubHere(lent: Lent, note?: (line: string) => void, folder = clientFolder()): McpHub {
  return new McpHub({
    lent,
    config: join(folder, "config.toml"),
    consent: new McpConsent(join(folder, "mcp-on.json")),
    ...(note ? { note } : {}),
  });
}

/** The servers of one computer: started when on, stopped with the worker. */
export class McpHub {
  private readonly servers = new Map<string, Running>();
  private readonly listeners = new Set<(tools: McpToolInfo[]) => void>();
  private problems: string[] = [];
  private stopped = false;
  private readonly unwatch: () => void;

  constructor(private readonly opts: McpHubOptions) {
    this.unwatch = opts.lent.onChange(() => void this.refresh());
  }

  /** Reads the servers again: new ones that are on start, gone or changed ones stop. */
  async refresh(): Promise<void> {
    if (this.stopped) return;
    const { specs, problems } = readServers(this.opts.lent.all, this.opts.config, this.opts.env ?? process.env);
    this.problems = problems;
    for (const p of problems) this.opts.note?.(`mcp: ${p}`);
    for (const [name, r] of this.servers) {
      const now = specs.find((s) => s.name === name);
      if (!now || now.hash !== r.spec.hash || now.folder !== r.spec.folder) {
        this.servers.delete(name);
        await this.shut(r);
      }
    }
    const starting: Promise<void>[] = [];
    for (const spec of specs) {
      if (this.servers.has(spec.name)) continue;
      const r: Running = { spec, state: "off", tools: [], restarts: 0 };
      this.servers.set(spec.name, r);
      if (this.isOn(spec)) starting.push(this.start(r));
    }
    await Promise.all(starting);
    this.changed();
  }

  private isOn(spec: McpSpec): boolean {
    return !spec.folder || this.opts.consent.has(spec);
  }

  list(): McpServerInfo[] {
    return [...this.servers.values()].map((r) => ({
      name: r.spec.name,
      ...(r.spec.folder ? { folder: r.spec.folder } : {}),
      transport: r.spec.transport.type,
      state: r.state,
      tools: r.tools.length,
      ...(r.error ? { error: r.error } : {}),
    }));
  }

  /** What could not be read, by file. */
  get troubles(): string[] {
    return [...this.problems];
  }

  /** Turns a server on or off. One of the wisp config is always on. */
  async turn(name: string, on: boolean): Promise<McpServerInfo[]> {
    const r = this.servers.get(name);
    if (!r) throw new Error(`no MCP server ${name} here`);
    if (!r.spec.folder) {
      if (!on) throw new Error(`${name} is in this computer's wisp config: take it out there`);
    } else {
      this.opts.consent.set(r.spec, on);
    }
    if (on && (r.state === "off" || r.state === "failed")) {
      r.restarts = 0;
      await this.start(r);
    } else if (!on) {
      await this.shut(r);
      r.state = "off";
      r.tools = [];
      r.error = undefined;
    }
    this.changed();
    return this.list();
  }

  /** The tools of every server that is on, capped per server and in all. */
  tools(): McpToolInfo[] {
    const all: McpToolInfo[] = [];
    for (const r of this.servers.values()) {
      if (r.state !== "on") continue;
      for (const t of r.tools) if (all.length < MCP_LIMITS.tools) all.push(t);
    }
    return all;
  }

  onChange(listener: (tools: McpToolInfo[]) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private changed() {
    const tools = this.tools();
    for (const listener of this.listeners) listener(tools);
  }

  /** Calls a tool. Always resolves: a failure is text the agent reads. */
  async call(server: string, tool: string, args: unknown): Promise<{ ok: boolean; blocks: McpBlock[] }> {
    const fail = (text: string) => ({ ok: false, blocks: [{ type: "text" as const, text }] });
    const r = this.servers.get(server);
    if (!r?.client || r.state !== "on") return fail(`the MCP server ${server} is not running on this computer`);
    if (!r.tools.some((t) => t.name === tool)) return fail(`${server} has no tool ${tool}`);
    const input = typeof args === "object" && args !== null && !Array.isArray(args) ? args : {};
    try {
      const result = await r.client.callTool({ name: tool, arguments: input as Record<string, unknown> }, undefined, {
        timeout: CALL_MS,
      });
      return { ok: result.isError !== true, blocks: blocksOf(result.content) };
    } catch (error) {
      return fail(`${server} failed: ${(error as Error).message}`);
    }
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.unwatch();
    await Promise.all([...this.servers.values()].map((r) => this.shut(r)));
    this.servers.clear();
  }

  private async shut(r: Running) {
    r.stopping = true;
    const client = r.client;
    r.client = undefined;
    await client?.close().catch(() => {});
  }

  private async start(r: Running): Promise<void> {
    r.state = "starting";
    r.stopping = false;
    r.error = undefined;
    const client = new Client({ name: "wisp", version: "1" });
    const transport = this.transportOf(r.spec);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ms = this.opts.startMs ?? START_MS;
    try {
      await Promise.race([
        client.connect(transport),
        new Promise((_, no) => {
          timer = setTimeout(() => no(new Error(`it did not start within ${Math.round(ms / 1000)} s`)), ms);
        }),
      ]);
      r.client = client;
      r.tools = await this.listed(r.spec.name, client);
      r.state = "on";
    } catch (error) {
      await client.close().catch(() => {});
      r.client = undefined;
      r.state = "failed";
      r.tools = [];
      r.error = (error as Error).message.slice(0, 300);
      this.opts.note?.(`mcp: ${r.spec.name} failed: ${r.error}`);
      return;
    } finally {
      clearTimeout(timer);
    }
    client.setNotificationHandler(ToolListChangedNotificationSchema, async () => {
      if (r.client !== client) return;
      r.tools = await this.listed(r.spec.name, client).catch(() => r.tools);
      this.changed();
    });
    client.onclose = () => {
      if (r.stopping || r.client !== client || this.stopped) return;
      r.client = undefined;
      r.tools = [];
      if (r.restarts < 1) {
        r.restarts++;
        this.opts.note?.(`mcp: ${r.spec.name} stopped: starting it again`);
        void this.start(r).then(() => this.changed());
      } else {
        r.state = "failed";
        r.error = "it stopped twice";
      }
      this.changed();
    };
  }

  private transportOf(spec: McpSpec): Transport {
    const t = spec.transport;
    if (t.type === "stdio") {
      const env = { ...(this.opts.env ?? process.env), ...t.env };
      return new StdioClientTransport({
        command: t.command,
        args: t.args,
        env: Object.fromEntries(Object.entries(env).filter((e): e is [string, string] => typeof e[1] === "string")),
        cwd: spec.folder ?? this.opts.lent.root,
        stderr: "ignore",
      });
    }
    const requestInit = { headers: t.headers };
    if (t.type === "sse") return new SSEClientTransport(new URL(t.url), { requestInit });
    return new StreamableHTTPClientTransport(new URL(t.url), { requestInit });
  }

  /** Its tools, capped and cut: a schema too large or not an object is left out. */
  private async listed(server: string, client: Client): Promise<McpToolInfo[]> {
    const tools: McpToolInfo[] = [];
    let cursor: string | undefined;
    do {
      const page = await client.listTools(cursor ? { cursor } : undefined, { timeout: START_MS });
      for (const t of page.tools) {
        if (tools.length >= MCP_LIMITS.perServer) break;
        const schema = t.inputSchema as Record<string, unknown>;
        if (!/^[A-Za-z0-9_-]{1,64}$/.test(t.name) || schema?.type !== "object") continue;
        if (JSON.stringify(schema).length > MCP_LIMITS.schema) continue;
        tools.push({
          server,
          name: t.name,
          ...(t.description ? { description: t.description.slice(0, MCP_LIMITS.description) } : {}),
          inputSchema: schema,
          ...(t.annotations?.readOnlyHint ? { readOnly: true } : {}),
        });
      }
      cursor = tools.length < MCP_LIMITS.perServer ? page.nextCursor : undefined;
    } while (cursor);
    return tools;
  }
}

/** A result's content as text and pictures: the text capped, a picture kept while it fits. */
export function blocksOf(content: unknown): McpBlock[] {
  const blocks: McpBlock[] = [];
  let text = 0;
  let pictures = 0;
  for (const b of Array.isArray(content) ? content : []) {
    const block = b as {
      type?: unknown;
      text?: unknown;
      data?: unknown;
      mimeType?: unknown;
      resource?: { uri?: unknown };
    };
    if (block.type === "text" && typeof block.text === "string") {
      const room = MCP_LIMITS.result - text;
      if (room <= 0) continue;
      const kept =
        block.text.length > room
          ? `${block.text.slice(0, room)}\n[cut at ${MCP_LIMITS.result} characters]`
          : block.text;
      text += kept.length;
      blocks.push({ type: "text", text: kept });
    } else if (block.type === "image" && typeof block.data === "string" && typeof block.mimeType === "string") {
      const bytes = Math.floor((block.data.length * 3) / 4);
      if (PICTURES.includes(block.mimeType) && pictures + bytes <= MAX_IMAGE_BYTES) {
        pictures += bytes;
        blocks.push({ type: "image", mime: block.mimeType, data: block.data });
      } else {
        blocks.push({ type: "text", text: "[a picture too large to pass on]" });
      }
    } else if (block.type === "resource") {
      blocks.push({ type: "text", text: `[a resource: ${String(block.resource?.uri ?? "")}]` });
    } else {
      blocks.push({ type: "text", text: `[${String(block.type)} content, not passed on]` });
    }
  }
  return blocks.length ? blocks : [{ type: "text", text: "(no output)" }];
}
