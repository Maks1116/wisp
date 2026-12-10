import { getSessionInfo, query, type Query, type SDKMessage, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import type { AskId, CallId, Choice, EndReason, Image, LimitWindow, Usage } from "../protocol.ts";
import type { Driver, DriverContext } from "./driver.ts";
import { imageSize } from "./image.ts";

export type ClaudeOptions = { keepApiKey: boolean };

const LOGIN =
  "Claude Code is not signed in. Run `claude` in a terminal, sign in with /login, then send the prompt again.";

/** Set by a Claude Code session for its own children; a core started inside one must not pass them on. */
export const NESTED = [
  "AI_AGENT",
  "CLAUDECODE",
  "CLAUDE_CODE_CHILD_NOTES_DIR",
  "CLAUDE_CODE_CHILD_SESSION",
  "CLAUDE_CODE_ENTRYPOINT",
  "CLAUDE_CODE_EXECPATH",
  "CLAUDE_CODE_MESSAGING_SOCKET",
  "CLAUDE_CODE_MESSAGING_TOKEN",
  "CLAUDE_CODE_SESSION_ATTENDED",
  "CLAUDE_CODE_SESSION_ID",
  "CLAUDE_CODE_STARTER_READS_FOLDER_SETTINGS",
  "CLAUDE_EFFORT",
  "CLAUDE_PID",
];

const CHOICES: Choice[] = [
  { id: "allow", label: "Allow", kind: "allow" },
  { id: "allow_always", label: "Always allow", kind: "allow_always" },
  { id: "reject", label: "Reject", kind: "reject" },
];

/** One long-lived Claude Code process per agent, fed prompts through its streaming input. */
export function claudeDriver(ctx: DriverContext, options: ClaudeOptions): Driver {
  let run: { q: Query; inbox: Inbox<SDKUserMessage>; done: Promise<void> } | undefined;
  let turn = false;
  let cancelled = false;
  let refused = false;
  let loggedOut = false;
  let stopping = false;
  let starting = false;
  let costBase: number | undefined;
  let stderr = "";
  const asks = new Map<AskId, (choice: string | null) => void>();
  const streaming = new Map<string, string>();
  const blocks = new Map<string, number>();
  const windows = new Map<string, LimitWindow>();
  const denied = new Map<CallId, string | undefined>();
  const asked = new Set<CallId>();
  let claudeSession: string | undefined;
  let context: { model: string; used: number } | undefined;

  function start() {
    const inbox = createInbox<SDKUserMessage>();
    const env = { ...process.env };
    if (!options.keepApiKey) delete env.ANTHROPIC_API_KEY;
    for (const name of NESTED) delete env[name];
    stderr = "";
    costBase = ctx.resume ? undefined : 0;
    starting = true;
    ctx.emit({ type: "agent_state", state: "starting" });
    const q = query({
      prompt: inbox,
      options: {
        cwd: ctx.cwd,
        env,
        includePartialMessages: true,
        pathToClaudeCodeExecutable: Bun.which("claude") ?? undefined,
        resume: ctx.resume,
        stderr: (data) => (stderr = (stderr + data).slice(-2000)),
        canUseTool: (name, input, { signal, suggestions, title, toolUseID, suppressAlwaysAllowRule }) =>
          new Promise((resolve) => {
            const ask = crypto.randomUUID();
            asked.add(toolUseID);
            const settle = (choice: string | null) => {
              asks.delete(ask);
              if (choice === "allow") resolve({ behavior: "allow" });
              else if (choice === "allow_always") resolve({ behavior: "allow", updatedPermissions: suggestions });
              else resolve({ behavior: "deny", message: choice ? "The user rejected this." : "The user cancelled." });
            };
            asks.set(ask, settle);
            signal.addEventListener("abort", () => settle(null));
            const choices = suppressAlwaysAllowRule ? CHOICES.filter((c) => c.kind !== "allow_always") : CHOICES;
            ctx.emit({ type: "asked", ask, call: toolUseID, title: title ?? toolTitle(name, input, ctx.cwd), choices });
          }),
      },
    });
    const current = { q, inbox, done: Promise.resolve() };
    current.done = consume(current);
    run = current;
  }

  async function consume(current: NonNullable<typeof run>) {
    let why = "the Claude Code process ended";
    try {
      for await (const message of current.q) handle(message);
    } catch (error) {
      why = error instanceof Error ? error.message : String(error);
    }
    if (stopping || run !== current) return;
    run = undefined;
    for (const settle of asks.values()) settle(null);
    const message = stderr.trim() ? `${why}: ${stderr.trim()}` : why;
    if (turn) end("failed", message);
    ctx.emit({ type: "agent_state", state: loggedOut ? "needs_login" : "failed", message: loggedOut ? LOGIN : message });
  }

  function end(reason: EndReason, message?: string, usage?: Usage) {
    turn = false;
    ctx.emit({ type: "turn_ended", reason, message, usage });
  }

  function handle(m: SDKMessage) {
    const parent = "parent_tool_use_id" in m ? (m.parent_tool_use_id ?? undefined) : undefined;
    switch (m.type) {
      case "system":
        if (m.subtype === "init") {
          claudeSession = m.session_id;
          ctx.remember(m.session_id);
          ctx.emit({ type: "agent_model", model: m.model });
          if (starting) ctx.emit({ type: "agent_state", state: turn ? "working" : "ready" });
          starting = false;
        } else if (m.subtype === "model_refusal_no_fallback") refused = true;
        else if (m.subtype === "permission_denied" && !asked.has(m.tool_use_id))
          denied.set(m.tool_use_id, m.decision_reason || m.decision_reason_type);
        return;
      case "stream_event": {
        const e = m.event;
        if (e.type === "message_start") {
          streaming.set(parent ?? "", e.message.id);
          const u = e.message.usage;
          if (!parent) context = { model: e.message.model, used: u.input_tokens + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) };
        }
        if (e.type !== "content_block_delta") return;
        const id = `${streaming.get(parent ?? "")}:${e.index}`;
        if (e.delta.type === "text_delta") ctx.emit({ type: "delta", id, kind: "message", text: e.delta.text, parent });
        if (e.delta.type === "thinking_delta" && e.delta.thinking)
          ctx.emit({ type: "delta", id, kind: "thinking", text: e.delta.thinking, parent });
        return;
      }
      case "assistant": {
        if (m.error === "authentication_failed") loggedOut = true;
        for (const block of m.message.content) {
          const index = blocks.get(m.message.id) ?? 0;
          blocks.set(m.message.id, index + 1);
          const id = `${m.message.id}:${index}`;
          if (block.type === "text") ctx.emit({ type: "message", id, text: block.text, parent });
          else if (block.type === "thinking" && block.thinking) ctx.emit({ type: "thinking", id, text: block.thinking, parent });
          else if (block.type === "tool_use")
            ctx.emit({
              type: "tool_call",
              call: block.id,
              name: block.name,
              title: toolTitle(block.name, block.input, ctx.cwd),
              input: block.input,
              parent,
            });
        }
        return;
      }
      case "user": {
        if (typeof m.message.content === "string") return;
        for (const block of m.message.content)
          if (block.type === "tool_result") {
            const call = block.tool_use_id;
            const marker = denied.has(call) ? { denied: denied.get(call) ? { reason: denied.get(call) } : {} } : {};
            denied.delete(call);
            ctx.emit({ type: "tool_result", call, ok: !block.is_error, ...resultContent(ctx.blobs, call, block.content), ...marker });
          }
        return;
      }
      case "result": {
        const cost = costBase === undefined ? undefined : m.total_cost_usd - costBase;
        costBase = m.total_cost_usd;
        const usage = {
          input: m.usage.input_tokens,
          output: m.usage.output_tokens,
          cacheRead: m.usage.cache_read_input_tokens,
          cacheWrite: m.usage.cache_creation_input_tokens,
          costUsd: cost,
          durationMs: m.duration_ms,
        };
        blocks.clear();
        asked.clear();
        if (claudeSession) void suggestTitle(claudeSession);
        if (!turn) return;
        if (loggedOut) {
          end("failed", LOGIN, usage);
          ctx.emit({ type: "agent_state", state: "needs_login", message: LOGIN });
          close();
          return;
        }
        const failure = m.subtype === "success" ? (m.is_error ? m.result : undefined) : m.errors.join("; ") || m.subtype;
        if (cancelled) end("cancelled", undefined, usage);
        else if (refused || m.stop_reason === "refusal") end("refused", undefined, usage);
        else if (m.stop_reason === "max_tokens") end("max_tokens", undefined, usage);
        else if (failure !== undefined) end("failed", failure, usage);
        else end("completed", undefined, usage);
        const window = context && m.modelUsage[context.model]?.contextWindow;
        if (context && window) ctx.emit({ type: "agent_context", usedTokens: context.used, windowTokens: window });
        ctx.emit({ type: "agent_state", state: "ready" });
        return;
      }
      case "rate_limit_event": {
        for (const w of limitWindows(m.rate_limit_info)) windows.set(w.name, w);
        ctx.emit({ type: "limits", windows: [...windows.values()] });
        return;
      }
    }
  }

  /** Claude Code writes its own title into its transcript during the first turn; offer it once it is there. */
  async function suggestTitle(session: string) {
    const info = await getSessionInfo(session, { dir: ctx.cwd }).catch(() => undefined);
    if (info?.customTitle) ctx.emit({ type: "title", title: info.customTitle });
  }

  function close() {
    if (!run) return;
    const { q, inbox } = run;
    run = undefined;
    for (const settle of asks.values()) settle(null);
    inbox.end();
    q.close();
  }

  return {
    prompt(text) {
      turn = true;
      cancelled = refused = loggedOut = false;
      if (run) ctx.emit({ type: "agent_state", state: "working" });
      else start();
      run!.inbox.push({ type: "user", message: { role: "user", content: text }, parent_tool_use_id: null });
    },
    answer(ask, choice) {
      asks.get(ask)?.(choice);
    },
    cancel() {
      if (!turn || !run) return;
      cancelled = true;
      for (const settle of asks.values()) settle(null);
      run.q.interrupt().catch(() => {});
    },
    async stop() {
      stopping = true;
      const done = run?.done;
      close();
      await Promise.race([done, Bun.sleep(3000)]);
    },
  };
}

type Reported = { utilization?: number; resetsAt?: number };

/** Plan windows from a rate limit event: `unifiedWindows` when the CLI sends it, else the one documented window. */
function limitWindows(info: Reported & { rateLimitType?: string; unifiedWindows?: Record<string, Reported> }): LimitWindow[] {
  const reported = info.unifiedWindows ?? (info.rateLimitType ? { [info.rateLimitType]: info } : {});
  return Object.entries(reported).flatMap(([name, w]) =>
    typeof w.utilization === "number"
      ? [{ name, usedPercent: Math.round(w.utilization * 1000) / 10, ...(w.resetsAt ? { resetsAt: w.resetsAt * 1000 } : {}) }]
      : [],
  );
}

function resultContent(dir: string, call: CallId, content: unknown): { text: string; images?: Image[] } {
  if (typeof content === "string") return { text: content };
  if (!Array.isArray(content)) return { text: "" };
  const texts: string[] = [];
  const images: Image[] = [];
  for (const block of content) {
    if (block.type === "text") texts.push(block.text);
    if (block.type === "image" && block.source?.type === "base64") images.push(saveImage(dir, call, images.length, block.source));
  }
  return images.length ? { text: texts.join("\n"), images } : { text: texts.join("\n") };
}

function saveImage(dir: string, call: CallId, n: number, source: { media_type: string; data: string }): Image {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, `${call.replace(/[^\w-]/g, "_")}-${n}.${source.media_type.split("/")[1] ?? "bin"}`);
  const bytes = Buffer.from(source.data, "base64");
  writeFileSync(path, bytes, { mode: 0o600 });
  return { path, mime: source.media_type, ...imageSize(bytes) };
}

/** A short human line for a tool call: `Write hello.txt`, `Bash: ls -la`. */
export function toolTitle(name: string, input: unknown, cwd: string): string {
  const i = (input ?? {}) as Record<string, unknown>;
  if (name === "Bash" && typeof i.command === "string") return clip(`Bash: ${i.command}`);
  const path = i.file_path ?? i.notebook_path ?? i.path;
  if (typeof path === "string") return clip(`${name} ${path.startsWith(cwd + "/") ? relative(cwd, path) : path}`);
  const main = i.pattern ?? i.url ?? i.query ?? i.description ?? i.prompt;
  return typeof main === "string" ? clip(`${name}: ${main}`) : name;
}

function clip(text: string): string {
  const line = text.split("\n")[0]!;
  return line.length > 80 ? line.slice(0, 79) + "…" : line;
}

type Inbox<T> = AsyncIterable<T> & { push(item: T): void; end(): void };

function createInbox<T>(): Inbox<T> {
  const items: T[] = [];
  let ended = false;
  let wake: (() => void) | undefined;
  return {
    push(item) {
      items.push(item);
      wake?.();
    },
    end() {
      ended = true;
      wake?.();
    },
    async *[Symbol.asyncIterator]() {
      while (true) {
        if (items.length) yield items.shift()!;
        else if (ended) return;
        else await new Promise<void>((r) => (wake = r));
      }
    },
  };
}
