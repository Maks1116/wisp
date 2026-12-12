import {
  getSessionInfo,
  query,
  type AccountInfo,
  type EffortLevel,
  type ModelInfo,
  type PermissionMode,
  type SlashCommand,
  type Query,
  type SDKMessage,
  type SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative } from "node:path";
import type {
  Account, AskId, CallId, Choice, Command, EndReason, FileChange, Image, LimitWindow, ModelOption, Option, Usage } from "../protocol.ts";
import type { AgentChoice, Baseline, Driver, DriverContext } from "./driver.ts";
import { claudeConfigDir, readCatalog, type CatalogMarks } from "./catalog.ts";
import { carryConversation, DEFAULT_PROFILE, signInCommand, type ProfileSpec } from "./profiles.ts";
import { imageSize } from "./image.ts";

/** `allowBypass`: offer the mode that skips every permission check. Off unless the core was started with --allow-bypass. */
/** `profiles`: the account profiles the core knows, by id. One not listed runs as `default`. */
export type ClaudeOptions = { keepApiKey: boolean; allowBypass?: boolean; profiles?: ProfileSpec[] };

const EFFORTS: EffortLevel[] = ["low", "medium", "high", "xhigh", "max"];

const BYPASS = "bypassPermissions";

/** The modes this core offers: the bypass mode only with --allow-bypass. */
export function claudeModes(allowBypass: boolean): Option[] {
  return MODES.filter((m) => m.id !== BYPASS || allowBypass).map(({ id, name, description }) => ({ id, name, description }));
}

/** Claude Code's permission modes, in the order its own Shift+Tab cycles through the common ones. */
export const MODES: (Option & { id: PermissionMode })[] = [
  { id: "default", name: "Ask", description: "Asks before edits and commands that are not allowed yet" },
  { id: "acceptEdits", name: "Accept edits", description: "Edits files in the folder without asking, asks for the rest" },
  { id: "plan", name: "Plan", description: "Reads and plans, changes nothing until the plan is approved" },
  { id: "auto", name: "Auto", description: "A classifier approves or refuses each request" },
  { id: "dontAsk", name: "Don't ask", description: "Refuses whatever is not allowed already, never asks" },
  { id: BYPASS, name: "Bypass", description: "Skips every permission check" },
];

/** What to tell the owner when Claude Code is not signed in under a profile. wisp never signs in itself. */
function loginMessage(profile: ProfileSpec): string {
  if (!profile.dir) return "Claude Code is not signed in. Run `claude` in a terminal, sign in with /login, then send the prompt again.";
  return `Claude Code is not signed in for the profile ${profile.id}. Run \`${signInCommand(profile.dir)}\` in a terminal, sign in with /login, then send the prompt again.`;
}

/** Running Claude Code processes by config folder, so an account can be asked of one already up. */
const running = new Map<string, Set<Query>>();
/** The last account each config folder reported signed in. Kept in memory only, never logged. */
const signedIn = new Map<string, Account>();

/**
 * What Claude Code reports as signed in under a profile: from a process already running for its
 * folder, else the options probe's answer, else a process started only to ask (no model turn).
 * Undefined when not signed in. `tokenSource` and `apiKeySource` are not passed on.
 */
export async function claudeAccount(profile: ProfileSpec, keepApiKey: boolean): Promise<Account | undefined> {
  const dir = profile.dir ?? claudeConfigDir();
  const up = running.get(dir)?.values().next().value;
  if (up) return remember(dir, await up.accountInfo());
  if (signedIn.has(dir)) return signedIn.get(dir);
  const inbox = createInbox<SDKUserMessage>();
  const probe = query({ prompt: inbox, options: { cwd: homedir(), env: claudeEnv(keepApiKey, profile.dir), pathToClaudeCodeExecutable: Bun.which("claude") ?? undefined } });
  try {
    return remember(dir, await probe.accountInfo());
  } finally {
    inbox.end();
    probe.close();
  }
}

/** Drops what is kept for a profile's folder, so the next ask starts a fresh probe. */
export function claudeForget(profile: ProfileSpec): void {
  const dir = profile.dir ?? claudeConfigDir();
  signedIn.delete(dir);
  for (const key of [...probes.keys()]) if ((JSON.parse(key) as string[])[0] === dir) probes.delete(key);
}

/** Keeps a signed-in answer for the folder and forgets one that is not. */
function remember(dir: string, info: AccountInfo): Account | undefined {
  const account = accountOf(info);
  if (account) signedIn.set(dir, account);
  else signedIn.delete(dir);
  return account;
}

export function accountOf(info: AccountInfo): Account | undefined {
  const account: Account = {};
  if (info.email) account.email = info.email;
  if (info.organization) account.organization = info.organization;
  if (info.subscriptionType) account.plan = info.subscriptionType;
  const signed = Object.keys(account).length > 0 || (info.apiProvider !== undefined && info.apiProvider !== "firstParty");
  if (info.apiProvider) account.provider = info.apiProvider;
  return signed ? account : undefined;
}

/** The environment for Claude Code under a profile folder (none for `default`). */
function claudeEnv(keepApiKey: boolean, dir: string | undefined) {
  const env = { ...process.env };
  if (!keepApiKey) delete env.ANTHROPIC_API_KEY;
  for (const name of NESTED) delete env[name];
  // A profile is only this: the folder Claude Code reads its own settings and sign-in from.
  if (dir) env.CLAUDE_CONFIG_DIR = dir;
  return env;
}

/** Model and command lists by profile folder and working folder, shared by every driver of the core. */
const probes = new Map<string, Promise<{ models: ModelInfo[]; commands: SlashCommand[] }>>();

/** The lists of a Claude Code process started only to ask: about 100 ms, no model turn. Kept per folder pair. */
function probeLists(profile: ProfileSpec, cwd: string, keepApiKey: boolean): Promise<{ models: ModelInfo[]; commands: SlashCommand[] }> {
  const dir = profile.dir ?? claudeConfigDir();
  const key = JSON.stringify([dir, cwd]);
  const kept = probes.get(key);
  if (kept) return kept;
  const probed = (async () => {
    const inbox = createInbox<SDKUserMessage>();
    const probe = query({ prompt: inbox, options: { cwd, env: claudeEnv(keepApiKey, profile.dir), pathToClaudeCodeExecutable: Bun.which("claude") ?? undefined } });
    try {
      const lists = { models: await probe.supportedModels(), commands: await probe.supportedCommands() };
      await probe.accountInfo().then((info) => remember(dir, info), () => undefined);
      return lists;
    } finally {
      inbox.end();
      probe.close();
    }
  })();
  probes.set(key, probed);
  probed.catch(() => probes.delete(key));
  return probed;
}

/**
 * What Claude Code runs with under a profile when nothing is chosen, from a probe in the home
 * folder: its models, and its `default` entry (else the first) as the model in force. No mode:
 * Claude Code says it only when a turn starts, and wisp does not read its settings to guess.
 */
export async function claudeBaseline(profile: ProfileSpec, keepApiKey: boolean): Promise<Baseline | undefined> {
  if (profile.dir && !isDir(profile.dir)) return undefined;
  const { models } = await probeLists(profile, homedir(), keepApiKey);
  const first = models.find((m) => m.value === "default") ?? models[0];
  if (!first) return undefined;
  return {
    models: models.map((m) => ({ id: m.value, name: m.displayName, ...(m.resolvedModel && m.resolvedModel !== m.value ? { resolved: m.resolvedModel } : {}) })),
    model: first.value,
  };
}

/** Set by a Claude Code session for its own children. A core started inside one must not pass them on. */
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
  let run: { q: Query; inbox: Inbox<SDKUserMessage>; done: Promise<void>; dir: string } | undefined;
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
  /** Tool names by call, to read each result's structured output. */
  const names = new Map<CallId, string>();
  let claudeSession: string | undefined;
  let context: { model: string; used: number } | undefined;
  let window: number | undefined;
  let compactAt: number | undefined;
  /** Background tasks that finished since the last turn, as Claude Code tells them. */
  const tasks = new Map<string, string>();
  const finished: string[] = [];
  const chosen: AgentChoice = { ...ctx.chosen };
  const modes = claudeModes(options.allowBypass ?? false);
  /** The conversation to resume at the next start. Cleared when it could not follow a profile change. */
  let resumeId = ctx.resume || undefined;
  const specOf = (id: string): ProfileSpec => ctx.profileSpec?.(id) ?? options.profiles?.find((p) => p.id === id) ?? { id };
  const profile = (): ProfileSpec => specOf(chosen.profile ?? DEFAULT_PROFILE);
  /** Where Claude Code keeps this profile's files: its folder, or the default one. */
  const configDir = (p = profile()) => p.dir ?? claudeConfigDir();

  /** Starts Claude Code under the agent's profile. False when the profile's folder is missing. */
  function start(): boolean {
    const spec = profile();
    if (spec.dir && !isDir(spec.dir)) {
      const message = loginMessage(spec);
      if (turn) end("failed", message);
      ctx.emit({ type: "agent_state", state: "needs_login", message });
      return false;
    }
    const inbox = createInbox<SDKUserMessage>();
    const env = childEnv();
    stderr = "";
    const resume = claudeSession ?? resumeId;
    costBase = resume ? undefined : 0;
    starting = true;
    ctx.emit({ type: "agent_state", state: "starting" });
    const q = query({
      prompt: inbox,
      options: {
        cwd: ctx.cwd,
        env,
        includePartialMessages: true,
        pathToClaudeCodeExecutable: Bun.which("claude") ?? undefined,
        resume,
        model: chosen.model,
        effort: chosen.effort ? (chosen.effort as EffortLevel) : undefined,
        permissionMode: modes.some((m) => m.id === chosen.mode) ? (chosen.mode as PermissionMode) : undefined,
        allowDangerouslySkipPermissions: options.allowBypass || undefined,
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
    const current = { q, inbox, done: Promise.resolve(), dir: configDir() };
    current.done = consume(current);
    run = current;
    running.set(current.dir, (running.get(current.dir) ?? new Set()).add(q));
    return true;
  }

  async function consume(current: NonNullable<typeof run>) {
    let why = "the Claude Code process ended";
    try {
      for await (const message of current.q) handle(message);
    } catch (error) {
      why = error instanceof Error ? error.message : String(error);
    }
    running.get(current.dir)?.delete(current.q);
    if (stopping || run !== current) return;
    run = undefined;
    for (const settle of asks.values()) settle(null);
    const message = stderr.trim() ? `${why}: ${stderr.trim()}` : why;
    if (turn) end("failed", message);
    ctx.emit({ type: "agent_state", state: loggedOut ? "needs_login" : "failed", message: loggedOut ? loginMessage(profile()) : message });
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
          ctx.emit({ type: "agent_mode", mode: m.permissionMode });
          if (starting) ctx.emit({ type: "agent_state", state: turn ? "working" : "ready" });
          else if (!turn && !stopping) wake();
          starting = false;
        } else if (m.subtype === "status" && m.permissionMode) ctx.emit({ type: "agent_mode", mode: m.permissionMode });
        else if (m.subtype === "compact_boundary") {
          const { trigger, pre_tokens, post_tokens } = m.compact_metadata;
          // What was measured before no longer holds. The next request, or Claude Code's own count, says.
          context = undefined;
          ctx.emit({ type: "compacted", auto: trigger === "auto", tokensBefore: pre_tokens, ...(post_tokens ? { tokensAfter: post_tokens } : {}) });
        } else if (m.subtype === "task_started") tasks.set(m.task_id, m.description);
        else if (m.subtype === "task_notification") finished.push(`Background task ${m.status}: ${tasks.get(m.task_id) ?? m.summary}`);
        else if (m.subtype === "model_refusal_no_fallback") refused = true;
        else if (m.subtype === "permission_denied" && !asked.has(m.tool_use_id))
          denied.set(m.tool_use_id, m.decision_reason || m.decision_reason_type);
        return;
      case "stream_event": {
        const e = m.event;
        if (e.type === "message_start") {
          streaming.set(parent ?? "", e.message.id);
          const u = e.message.usage;
          if (!parent) {
            context = { model: e.message.model, used: requestSize(u) };
            // Shown during the turn once the window is known. The session drops a repeat.
            if (window) ctx.emit({ type: "agent_context", usedTokens: context.used, windowTokens: window, ...(compactAt ? { compactAt } : {}) });
          }
        }
        if (e.type !== "content_block_delta") return;
        const id = `${streaming.get(parent ?? "")}:${e.index}`;
        if (e.delta.type === "text_delta") ctx.emit({ type: "delta", id, kind: "message", text: e.delta.text, parent });
        if (e.delta.type === "thinking_delta" && e.delta.thinking)
          ctx.emit({ type: "delta", id, kind: "thinking", text: e.delta.thinking, parent });
        return;
      }
      case "assistant": {
        if (m.error === "authentication_failed") {
          loggedOut = true;
          signedIn.delete(configDir());
        }
        if (m.error === "rate_limit") ctx.emit({ type: "limit_status", rejected: true });
        if (!parent && m.message.usage && context?.model === m.message.model) {
          const used = requestSize(m.message.usage);
          if (used !== context.used) {
            context.used = used;
            if (window) ctx.emit({ type: "agent_context", usedTokens: used, windowTokens: window, ...(compactAt ? { compactAt } : {}) });
          }
        }
        for (const block of m.message.content) {
          const index = blocks.get(m.message.id) ?? 0;
          blocks.set(m.message.id, index + 1);
          const id = `${m.message.id}:${index}`;
          if (block.type === "text") ctx.emit({ type: "message", id, text: block.text, parent });
          else if (block.type === "thinking" && block.thinking) ctx.emit({ type: "thinking", id, text: block.thinking, parent });
          else if (block.type === "tool_use") {
            names.set(block.id, block.name);
            ctx.emit({
              type: "tool_call",
              call: block.id,
              name: block.name,
              title: toolTitle(block.name, block.input, ctx.cwd),
              input: block.input,
              parent,
            });
          }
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
            const change = block.is_error ? undefined : fileChange(names.get(call) ?? "", m.tool_use_result, ctx.cwd);
            names.delete(call);
            ctx.emit({ type: "tool_result", call, ok: !block.is_error, ...resultContent(ctx.blobs, call, block.content), ...marker, ...(change ? { change } : {}) });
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
          end("failed", loginMessage(profile()), usage);
          ctx.emit({ type: "agent_state", state: "needs_login", message: loginMessage(profile()) });
          close();
          return;
        }
        const failure = m.subtype === "success" ? (m.is_error ? m.result : undefined) : m.errors.join("; ") || m.subtype;
        if (cancelled) end("cancelled", undefined, usage);
        else if (refused || m.stop_reason === "refusal") end("refused", undefined, usage);
        else if (m.stop_reason === "max_tokens") end("max_tokens", undefined, usage);
        else if (failure !== undefined) end("failed", failure, usage);
        else end("completed", undefined, usage);
        window = (context && m.modelUsage[context.model]?.contextWindow) ?? window;
        void measure(run!.q, context?.used, window);
        return;
      }
      case "rate_limit_event": {
        const info = m.rate_limit_info;
        ctx.emit({ type: "limit_status", rejected: info.status === "rejected", ...(info.resetsAt ? { resetsAt: info.resetsAt * 1000 } : {}) });
        for (const w of limitWindows(info)) windows.set(w.name, w);
        ctx.emit({ type: "limits", windows: [...windows.values()] });
        return;
      }
    }
  }

  /**
   * Records the context after a turn, then the agent as ready. Claude Code's own count (local, a few
   * ms) gives the size at which it compacts, and the size itself when no request measured it, as
   * after `/compact`.
   */
  async function measure(q: Query, used: number | undefined, windowTokens: number | undefined) {
    const counted = await Promise.race([q.getContextUsage({ detail: "summary" }), Bun.sleep(2000).then(() => undefined)]).catch(() => undefined);
    if (stopping) return;
    compactAt = counted?.isAutoCompactEnabled ? counted.autoCompactThreshold : undefined;
    const usedTokens = used ?? counted?.totalTokens;
    const size = windowTokens ?? counted?.rawMaxTokens;
    if (usedTokens !== undefined && size) ctx.emit({ type: "agent_context", usedTokens, windowTokens: size, ...(compactAt ? { compactAt } : {}) });
    if (!turn && run?.q === q) ctx.emit({ type: "agent_state", state: "ready" });
  }

  /** Claude Code started a turn with no prompt: a background task finished and it reports back. */
  function wake() {
    turn = true;
    cancelled = refused = loggedOut = false;
    ctx.emit({ type: "woke", text: finished.splice(0).join("\n") || "The agent started a turn on its own" });
    ctx.emit({ type: "agent_state", state: "working" });
  }

  /** Claude Code writes its own title into its transcript during the first turn. Offer it once it is there. */
  async function suggestTitle(session: string) {
    const info = await getSessionInfo(session, { dir: ctx.cwd }).catch(() => undefined);
    if (info?.customTitle) ctx.emit({ type: "title", title: info.customTitle });
  }

  function childEnv() {
    return claudeEnv(options.keepApiKey, profile().dir);
  }

  /** The running process's lists, or those of a process started only to ask: about 100 ms, no model turn. */
  async function lists(): Promise<{ models: ModelInfo[]; commands: SlashCommand[] }> {
    if (run) {
      const q = run.q;
      return { models: await q.supportedModels(), commands: await q.supportedCommands() };
    }
    return probeLists(profile(), ctx.cwd, options.keepApiKey);
  }

  async function configure(change: AgentChoice): Promise<AgentChoice> {
    const { model, effort, mode } = change;
    if (effort != null && !EFFORTS.includes(effort as EffortLevel)) throw new Error(`effort must be one of ${EFFORTS.join(" ")}`);
    if (mode !== undefined && !modes.some((m) => m.id === mode))
      throw new Error(mode === BYPASS ? "the core was not started with --allow-bypass" : `mode must be one of ${modes.map((m) => m.id).join(" ")}`);
    if (model !== undefined && !run) {
      const known = (await lists()).models;
      if (!known.some((m) => m.value === model || m.resolvedModel === model)) throw new Error(`Claude Code does not offer the model ${model}`);
    }
    const applied: AgentChoice = {};
    const q = run?.q;
    if (model !== undefined) {
      await q?.setModel(model);
      applied.model = chosen.model = model;
    }
    if (effort !== undefined) {
      await q?.applyFlagSettings({ effortLevel: (effort as EffortLevel | null) });
      applied.effort = chosen.effort = effort;
    }
    if (mode !== undefined) {
      const now = q ? ((await q.setPermissionMode(mode as PermissionMode))?.mode ?? mode) : mode;
      applied.mode = chosen.mode = now;
    }
    if (change.profile !== undefined && change.profile !== (chosen.profile ?? DEFAULT_PROFILE)) moveTo(change.profile);
    if (change.profile !== undefined) applied.profile = chosen.profile = change.profile;
    return applied;
  }

  /**
   * Another profile means another Claude Code process with another config folder. The conversation
   * goes along by copying its transcript there. When that cannot be done the next start is fresh,
   * and the owner is told.
   */
  function moveTo(id: string) {
    const from = configDir();
    const to = configDir(specOf(id));
    close();
    windows.clear();
    const conversation = claudeSession ?? resumeId;
    if (!conversation || from === to) return;
    const failed = carryConversation(from, to, conversation);
    if (!failed) return;
    claudeSession = resumeId = undefined;
    ctx.remember("");
    ctx.emit({ type: "fresh", reason: `the conversation could not be carried to the profile ${id}: ${failed}` });
  }

  function close() {
    if (!run) return;
    const { q, inbox } = run;
    running.get(run.dir)?.delete(q);
    run = undefined;
    for (const settle of asks.values()) settle(null);
    inbox.end();
    q.close();
  }

  return {
    prompt(text, images) {
      turn = true;
      finished.length = 0;
      cancelled = refused = loggedOut = false;
      if (run) ctx.emit({ type: "agent_state", state: "working" });
      else if (!start()) return;
      run!.inbox.push({ type: "user", message: { role: "user", content: promptContent(text, images) }, parent_tool_use_id: null });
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
    async options() {
      const { models, commands } = await lists();
      const marks = readCatalog(configDir());
      return {
        models: models.map((m) => modelOption(m, marks)),
        modes,
        commands: commands.map(command),
      };
    },
    configure,
    async stop() {
      stopping = true;
      const done = run?.done;
      close();
      await Promise.race([done, Bun.sleep(3000)]);
    },
  };
}

/**
 * `overflow` is in Claude Code's answer but not in the SDK's type. `marks` come from its model
 * catalog, matched by the id the row resolves to, so an alias gets its model's badge.
 */
/** A prompt as Claude takes it: plain text, or its pictures in base64 then the text. */
function promptContent(text: string, images: Image[] | undefined): SDKUserMessage["message"]["content"] {
  if (!images?.length) return text;
  const blocks = images.map((image) => ({
    type: "image" as const,
    source: { type: "base64" as const, media_type: image.mime as "image/png", data: readFileSync(image.path).toString("base64") },
  }));
  return text ? [...blocks, { type: "text" as const, text }] : blocks;
}

function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

export function modelOption(m: ModelInfo & { overflow?: boolean }, marks?: Map<string, CatalogMarks>): ModelOption {
  const option: ModelOption = { id: m.value, name: m.displayName, description: m.description, efforts: m.supportedEffortLevels ?? [] };
  if (m.resolvedModel && m.resolvedModel !== m.value) option.resolved = m.resolvedModel;
  if (m.overflow) option.overflow = true;
  const mark = marks?.get(m.resolvedModel ?? m.value);
  if (mark?.badge) option.badge = mark.badge;
  if (mark?.note) option.note = mark.note;
  if (mark?.program) option.program = true;
  return option;
}

function command(c: SlashCommand): Command {
  return c.argumentHint ? { name: c.name, description: c.description, argumentHint: c.argumentHint } : { name: c.name, description: c.description };
}

/** The context one request filled: what it read, cached or not, and what it wrote. */
export function requestSize(u: { input_tokens: number; output_tokens?: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null }): number {
  return u.input_tokens + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.output_tokens ?? 0);
}

type Patch = { oldStart: number; oldLines: number; newStart: number; newLines: number; lines: string[] };

/**
 * The file an Edit, Write or NotebookEdit result changed, from Claude Code's structured output
 * (`tool_use_result`, typed in sdk-tools.d.ts as FileEditOutput, FileWriteOutput and
 * NotebookEditOutput). Anything else, a staged edit, or an unexpected shape gives nothing.
 */
export function fileChange(name: string, result: unknown, cwd: string): FileChange | undefined {
  if (typeof result !== "object" || result === null) return undefined;
  const r = result as Record<string, unknown>;
  if (r.staged === true) return undefined;
  const where = (path: string) => (path.startsWith(cwd + "/") ? relative(cwd, path) : path);
  if (name === "NotebookEdit") {
    if (typeof r.notebook_path !== "string" || typeof r.new_source !== "string") return undefined;
    const [added, removed] = lineCounts(typeof r.old_source === "string" ? r.old_source : "", r.new_source);
    return { path: where(r.notebook_path), added, removed };
  }
  if ((name !== "Edit" && name !== "Write") || typeof r.filePath !== "string" || !Array.isArray(r.structuredPatch)) return undefined;
  let hunks = r.structuredPatch as Patch[];
  if (!hunks.every((h) => typeof h === "object" && h !== null && Array.isArray(h.lines) && h.lines.every((l) => typeof l === "string"))) return undefined;
  if (name === "Write" && r.type === "create" && !hunks.length && typeof r.content === "string") {
    const lines = r.content.split("\n");
    if (lines.at(-1) === "") lines.pop();
    hunks = lines.length ? [{ oldStart: 0, oldLines: 0, newStart: 1, newLines: lines.length, lines: lines.map((l) => "+" + l) }] : [];
  }
  const count = (mark: string) => hunks.reduce((n, h) => n + h.lines.filter((l) => l.startsWith(mark)).length, 0);
  return { path: where(r.filePath), added: count("+"), removed: count("-"), hunks };
}

/** Lines added and removed between two texts, around their common start and end. */
function lineCounts(before: string, after: string): [number, number] {
  const a = before ? before.split("\n") : [];
  const b = after ? after.split("\n") : [];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return [b.length - start - end, a.length - start - end];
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
