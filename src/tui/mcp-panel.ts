// `/mcp`: this computer's own MCP servers, for the sessions that run on it (kb/worker-mcp.md).
// Asked through the core, which answers only for the device's own computer.
import { homedir } from "node:os";
import type { Connection } from "../client/connection.ts";
import { shortPath } from "../client/places.ts";
import type { McpServerInfo } from "../protocol.ts";
import { openPanel } from "./panel.ts";
import { ownWorker } from "./reach.ts";
import { type Effect, notice, type State } from "./state.ts";
import type { PanelRow } from "./types.ts";

export type McpEffect = { kind: "mcp"; action: "list" | "on" | "off"; server?: string };

/** How often an open panel asks again, so a server that starts or fails shows it. */
export const MCP_REFRESH_MS = 2000;

export const MCP_NONE = "none: .mcp.json in a lent folder, or [mcp.NAME] in the wisp config";

/** Opens the panel at a computer that lends folders. Elsewhere one short notice. */
export function openMcp(state: State, effects: Effect[]) {
  if (!ownWorker(state)) {
    if (state.local) return notice(state, "sessions here use Claude Code's own MCP setup", "textDim", 6000);
    return notice(state, "this computer lends no folder now", "warn", 6000);
  }
  openPanel(state, "mcp", effects);
  effects.push({ kind: "mcp", action: "list" });
}

function stateWords(s: McpServerInfo): string {
  if (s.state === "failed") return `failed${s.error ? `: ${s.error}` : ""}`;
  return s.state;
}

export function mcpRows(servers: McpServerInfo[], home = homedir()): PanelRow[] {
  return servers.map((s) => {
    const from = s.folder ? `${shortPath(s.folder, home)}/.mcp.json` : "wisp config";
    const tools = s.state === "on" ? `   ${s.tools} tool${s.tools === 1 ? "" : "s"}` : "";
    const on = s.state === "on" || s.state === "starting";
    return {
      id: s.name,
      label: s.name,
      description: `${from}${tools}`,
      tags: [stateWords(s)],
      detail: on ? "enter - turn off" : "enter - turn on",
      ...(on ? { current: true } : {}),
    };
  });
}

/** Enter on a row: on turns off, the rest turn on. */
export function mcpChoose(row: PanelRow, effects: Effect[]) {
  effects.push({ kind: "mcp", action: row.current ? "off" : "on", server: row.id });
}

/** Asks the core, fills the open panel, and asks again while it stays open. */
export async function mcpRequest(state: State, c: Connection, effect: McpEffect, changed: () => void) {
  try {
    const { servers } = await c.request({
      type: "worker_mcp",
      action: effect.action,
      ...(effect.server ? { server: effect.server } : {}),
    });
    const panel = state.panel;
    if (panel?.kind !== "mcp") return;
    const at = panel.rows?.[panel.selected]?.id;
    panel.rows = mcpRows(servers);
    panel.selected = Math.max(
      0,
      panel.rows.findIndex((r) => r.id === at),
    );
  } catch (error) {
    if (state.panel?.kind === "mcp" && !state.panel.rows) state.panel.rows = [];
    notice(state, (error as Error).message, "warn", 6000);
  }
  changed();
  if (effect.action !== "list") return;
  setTimeout(() => {
    if (state.panel?.kind === "mcp") void mcpRequest(state, c, { kind: "mcp", action: "list" }, changed);
  }, MCP_REFRESH_MS).unref?.();
}
