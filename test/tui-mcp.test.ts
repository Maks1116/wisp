import { expect, test } from "bun:test";
import type { Connection } from "../src/client/connection.ts";
import type { McpServerInfo } from "../src/protocol.ts";
import { handle } from "../src/tui/input.ts";
import { key } from "../src/tui/keys.ts";
import { MCP_NONE, mcpRequest, mcpRows, openMcp } from "../src/tui/mcp-panel.ts";
import type { Effect, State } from "../src/tui/state.ts";
import { workersArrived } from "../src/tui/workers.ts";
import { shot, testState } from "./support/tui.ts";

const SERVERS: McpServerInfo[] = [
  { name: "github", transport: "stdio", state: "on", tools: 3 },
  { name: "docs", folder: "/home/ada/proj", transport: "stdio", state: "off", tools: 0 },
  { name: "db", folder: "/home/ada/proj", transport: "http", state: "failed", tools: 0, error: "exited with 1" },
];

/** A guest at its own computer, box, lending a folder. */
function lending(): State {
  const state = testState(110, 24);
  state.local = false;
  state.reach = "own";
  state.device = { id: "d1", name: "box" };
  workersArrived(state, {
    profiles: [],
    workers: [{ name: "box", os: "linux", root: "/home/ada/proj", device: "d1" }],
  } as never);
  return state;
}

/** A core that answers `worker_mcp` with `servers`, and keeps what it was asked. */
function core(servers: McpServerInfo[]) {
  const asked: unknown[] = [];
  const c = {
    request: async (body: unknown) => {
      asked.push(body);
      return { type: "mcp_servers", servers };
    },
  } as unknown as Connection;
  return { c, asked };
}

test("at a screen that lends nothing /mcp is one short line", () => {
  const owner = testState(110, 24);
  owner.local = true;
  const effects: Effect[] = [];
  openMcp(owner, effects);
  expect(owner.notice?.text).toBe("sessions here use Claude Code's own MCP setup");
  const away = testState(110, 24);
  away.local = false;
  openMcp(away, effects);
  expect(away.notice?.text).toBe("this computer lends no folder now");
  expect(effects).toEqual([]);
});

test("each server says where it comes from, its state and its tools, with the key on its row", async () => {
  const state = lending();
  const effects: Effect[] = [];
  openMcp(state, effects);
  expect(state.panel?.kind).toBe("mcp");
  expect(effects).toEqual([{ kind: "mcp", action: "list" }]);
  const { c, asked } = core(SERVERS);
  await mcpRequest(state, c, { kind: "mcp", action: "on", server: "docs" }, () => {});
  expect(asked).toEqual([{ type: "worker_mcp", action: "on", server: "docs" }]);
  const text = shot(state).text;
  expect(text).toContain("MCP servers");
  expect(text).toMatch(/github +wisp config {3}3 tools {3}on +enter - turn off/);
  expect(text).toMatch(/docs +\/home\/ada\/proj\/\.mcp\.json {3}off +enter - turn on/);
  expect(text).toContain("failed: exited with 1");
  handle(state, { type: "key", key: key("down") });
  expect(handle(state, { type: "key", key: key("enter") })).toEqual([{ kind: "mcp", action: "on", server: "docs" }]);
  expect(state.panel?.kind).toBe("mcp");
  handle(state, { type: "key", key: key("up") });
  expect(handle(state, { type: "key", key: key("enter") })).toEqual([{ kind: "mcp", action: "off", server: "github" }]);
});

test("with nothing configured the panel says where servers are read from", async () => {
  const state = lending();
  openMcp(state, []);
  await mcpRequest(state, core([]).c, { kind: "mcp", action: "on", server: "x" }, () => {});
  expect(shot(state).text).toContain(MCP_NONE);
});

test("a server whose definition changed comes back off, and a starting one reads as on its way", () => {
  const rows = mcpRows([
    { name: "a", folder: "/srv/p", transport: "stdio", state: "starting", tools: 0 },
    { name: "b", folder: "/srv/p", transport: "stdio", state: "off", tools: 0 },
  ]);
  expect(rows.map((r) => [r.tags, r.detail, !!r.current])).toEqual([
    [["starting"], "enter - turn off", true],
    [["off"], "enter - turn on", false],
  ]);
});
