import { mkdirSync } from "node:fs";
import { createSdkMcpServer, tool, type Options, type SdkMcpToolDefinition } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import type { WorkTool } from "../protocol.ts";
import type { DriverContext } from "./driver.ts";

type Worker = NonNullable<DriverContext["worker"]>;

/** Each wisp tool as Claude Code names it, and the built-in it stands for in the transcript. */
const BUILT_IN: Record<WorkTool, string> = { read: "Read", write: "Write", edit: "Edit", glob: "Glob", grep: "Grep", run: "Bash" };
const PREFIX = "mcp__wisp__";

/**
 * Built-ins switched off by name as well as by `tools: []`: what reads or changes this machine,
 * reaches the network from it, or starts a subagent.
 */
export const OFF = ["Agent", "Task", "Bash", "BashOutput", "KillShell", "Monitor", "Read", "Write", "Edit", "MultiEdit", "NotebookEdit", "Glob", "Grep", "LS", "WebFetch", "WebSearch", "Skill", "EnterWorktree", "ExitWorktree"];

/** The built-in name a wisp tool reads as in the transcript, so clients show it the same way. Other names pass. */
export function shownTool(name: string): string {
  const tool = name.startsWith(PREFIX) ? (name.slice(PREFIX.length) as WorkTool) : undefined;
  return (tool && BUILT_IN[tool]) || name;
}

/** The decision for a wisp tool before anyone is asked: reads and searches as the built-ins, writes and commands by mode. */
export function workerDecision(name: string, mode: string | undefined): "allow" | "deny" | "ask" {
  const tool = shownTool(name);
  if (tool === "Read" || tool === "Glob" || tool === "Grep") return "allow";
  if (mode === "plan") return "deny";
  if (mode === "acceptEdits" && (tool === "Write" || tool === "Edit")) return "allow";
  return "ask";
}

/** What wisp adds to the system prompt of a worker session, before the rest of the append. */
export function workerPrompt(worker: Worker, cwd: string): string {
  return [
    `The project of this session is on another machine: the worker "${worker.name}", running ${worker.os}, in the folder ${cwd}.`,
    "The files and the shell of the machine you run on are not the project, and you cannot reach that machine's files or shell.",
    "Use the wisp tools for everything: read, write, edit, glob, grep and run all act on the worker.",
    `Give paths on the worker, absolute under ${cwd} or relative to it. A path outside the worker's root folder is refused.`,
  ].join(" ");
}

/** The six tools, each forwarding its input to the worker as it came and giving back only its text. */
export function workerTools(worker: Worker): SdkMcpToolDefinition<any>[] {
  const forward = (name: WorkTool) => async (input: Record<string, unknown>) => {
    const r = await worker.call(name, input);
    return { content: [{ type: "text" as const, text: r.text }], ...(r.ok ? {} : { isError: true }) };
  };
  const path = z.string().describe("A path on the worker, absolute or relative to the session's folder");
  const readOnly = { annotations: { readOnlyHint: true } };
  return [
    tool("read", "Reads a file on the worker, with line numbers. offset is the first line (1 based), limit the number of lines (2000 by default).", { file_path: path, offset: z.number().int().optional(), limit: z.number().int().optional() }, forward("read"), readOnly),
    tool("write", "Writes a whole file on the worker, making its folders. Replaces a file that exists.", { file_path: path, content: z.string() }, forward("write")),
    tool(
      "edit",
      "Replaces old_string with new_string in a file on the worker. old_string must occur exactly once unless replace_all is true.",
      { file_path: path, old_string: z.string(), new_string: z.string(), replace_all: z.boolean().optional() },
      forward("edit"),
    ),
    tool("glob", "Lists files on the worker matching a glob pattern such as src/**/*.ts, under path or the session's folder.", { pattern: z.string(), path: path.optional() }, forward("glob"), readOnly),
    tool(
      "grep",
      "Searches file contents on the worker for a regular expression. output_mode: files_with_matches (default), content or count. glob filters the files.",
      { pattern: z.string(), path: path.optional(), glob: z.string().optional(), output_mode: z.enum(["files_with_matches", "content", "count"]).optional(), "-i": z.boolean().optional() },
      forward("grep"),
      readOnly,
    ),
    tool("run", "Runs a shell command on the worker in the session's folder. timeout in ms, 120000 by default, at most 600000.", { command: z.string(), timeout: z.number().int().optional() }, forward("run")),
  ];
}

/**
 * The query options of a worker session: every built-in tool off, the wisp tools in their place,
 * no MCP server from any config, and an empty folder of the core's as Claude Code's own cwd.
 */
export function workerOptions(worker: Worker, cwd: string, append: string | undefined): Partial<Options> & { append: string } {
  mkdirSync(worker.scratch, { recursive: true, mode: 0o700 });
  return {
    cwd: worker.scratch,
    tools: [],
    disallowedTools: OFF,
    toolAliases: Object.fromEntries(Object.entries(BUILT_IN).map(([tool, builtIn]) => [builtIn, PREFIX + tool])),
    mcpServers: { wisp: createSdkMcpServer({ name: "wisp", version: "1", tools: workerTools(worker), alwaysLoad: true }) },
    strictMcpConfig: true,
    append: [workerPrompt(worker, cwd), append].filter(Boolean).join("\n\n"),
  };
}
