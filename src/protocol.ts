// The contract between a core and its clients. Types and constants only: no I/O, no imports.
// Messages are JSON, one per line, UTF-8.

export const PROTOCOL = 1;

/** The largest line either side accepts. A peer that sends more is dropped. */
export const MAX_LINE = 4 * 1024 * 1024;

export type SessionId = string;
/** An agent within one session: `a1`, `a2`, … */
export type AgentId = string;
/** A tool call, as the agent names it. */
export type CallId = string;
/** A question waiting for a person's answer. */
export type AskId = string;

export type Actor =
  | { kind: "user"; name: string }
  | { kind: "agent"; agent: AgentId }
  | { kind: "core" };

// ── Events: what a session's log holds, in order ────────────────────────────────────────────

export type Event = { seq: number; at: number; by: Actor } & EventBody;

export type EventBody =
  | { type: "session_created"; cwd: string; title: string }
  /** The title changed: set by a person, or by the core from the first prompt. */
  | { type: "session_titled"; title: string }
  | { type: "agent_added"; agent: AgentId; backend: string }
  | { type: "agent_state"; agent: AgentId; state: AgentState; message?: string }
  /**
   * The model the agent runs on. By a person or the core: a choice, kept for the session and applied
   * again when the agent restarts. By the agent: the chosen id if there is one, else the backend's,
   * with `resolved` naming the backend's id when it differs from `model`.
   */
  | { type: "agent_model"; agent: AgentId; model: string; resolved?: string }
  /** The effort chosen for the agent, by a person or the core. `null` is the backend's default. */
  | { type: "agent_effort"; agent: AgentId; effort: string | null }
  /** The permission mode, as chosen (by a person or the core) or as the backend reports it (by the agent). */
  | { type: "agent_mode"; agent: AgentId; mode: string }
  /** A turn starts. By a person: what they sent. By the agent: the backend started a turn on its own, `text` says why. */
  | { type: "prompt"; agent: AgentId; text: string }
  | { type: "thinking"; agent: AgentId; id: string; text: string; parent?: CallId }
  | { type: "message"; agent: AgentId; id: string; text: string; parent?: CallId }
  | {
      type: "tool_call";
      agent: AgentId;
      call: CallId;
      name: string;
      title: string;
      input: unknown;
      parent?: CallId;
    }
  | {
      type: "tool_result";
      agent: AgentId;
      call: CallId;
      ok: boolean;
      text: string;
      images?: Image[];
      /** The backend refused to run the call (a permission rule or mode), with no question asked. */
      denied?: { reason?: string };
    }
  | {
      type: "asked";
      agent: AgentId;
      ask: AskId;
      call: CallId;
      title: string;
      choices: Choice[];
    }
  /**
   * How full the agent's context is, recorded after a turn when the backend tells. `compactAt`: the
   * size at which the backend compacts on its own, absent when it does not or does not say.
   */
  | { type: "agent_context"; agent: AgentId; usedTokens: number; windowTokens: number; compactAt?: number }
  /** The backend compacted the conversation, on its own (`auto`) or because it was asked to. */
  | { type: "compacted"; agent: AgentId; auto: boolean; tokensBefore: number; tokensAfter?: number }
  /** `choice` is null when the question was withdrawn: the turn was cancelled or the agent died. */
  | { type: "answered"; agent: AgentId; ask: AskId; choice: string | null }
  | { type: "cancel_requested"; agent: AgentId }
  | {
      type: "turn_ended";
      agent: AgentId;
      reason: EndReason;
      message?: string;
      usage?: Usage;
    };

/**
 * `idle`: no process, nothing wrong. `starting` → `ready` ⇄ `working`. `needs_login`: the
 * agent's own sign-in is missing. `message` says what to run. `failed`: it died. `message`
 * says why.
 */
export type AgentState = "idle" | "starting" | "ready" | "working" | "needs_login" | "failed";

export type EndReason = "completed" | "cancelled" | "refused" | "max_tokens" | "failed";

export type Choice = { id: string; label: string; kind: "allow" | "allow_always" | "reject" };

/** A picture a tool produced, stored beside the log. `path` is absolute on the core's machine. */
export type Image = { path: string; mime: string; width?: number; height?: number };

export type Usage = {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  costUsd?: number;
  durationMs: number;
};

// ── Client → core ───────────────────────────────────────────────────────────────────────────

/** The first line a client sends. */
export type Hello = { type: "hello"; protocol: number; client: string };

export type Request = { id: number } & RequestBody;

export type RequestBody =
  | { type: "list_sessions" }
  /** `like`: a session whose model, effort and mode the new one starts with. Ignored if it is gone. */
  | { type: "create_session"; cwd: string; title?: string; like?: SessionId }
  /** Stored events from seq `from` on, then live ones, in order with no gap. The reply follows the stored ones. */
  | { type: "attach"; session: SessionId; from: number }
  | { type: "detach"; session: SessionId }
  | { type: "set_title"; session: SessionId; title: string }
  /** `agent` may be left out while the session has one agent. Replies with the prompt's seq. */
  | { type: "prompt"; session: SessionId; agent?: AgentId; text: string }
  | { type: "answer"; session: SessionId; ask: AskId; choice: string }
  | { type: "cancel"; session: SessionId; agent?: AgentId }
  /** What the agent can be set to. Replies `agent_options`. */
  | { type: "agent_options"; session: SessionId; agent?: AgentId }
  /** Sets what is given, for the running process if there is one and for every later start. */
  | { type: "configure_agent"; session: SessionId; agent?: AgentId; model?: string; effort?: string | null; mode?: string }
  /** Stops every agent and the core. */
  | { type: "shutdown" };

// ── Core → client ───────────────────────────────────────────────────────────────────────────

export type CoreMessage =
  /**
   * The answer to `hello`. `user` is who the core takes this connection to be. `modes`: each
   * backend's permission modes, so a mode id can be shown by name without asking.
   */
  | { type: "welcome"; protocol: number; core: string; user: string; modes: Record<string, Option[]> }
  | { type: "reply"; id: number; result: Result }
  | { type: "error"; id?: number; code: ErrorCode; message: string }
  | { type: "event"; session: SessionId; event: Event }
  /** A session was created or its listing changed. Sent to every client, attached or not. */
  | { type: "session"; session: SessionInfo }
  /** The account's usage limits as the backend last reported them. Sent to every client and never stored. */
  | { type: "limits"; backend: string; windows: LimitWindow[] }
  /**
   * Text as it is written, never stored. The finished `message` or `thinking` with the same
   * `id` replaces it. A client that attaches mid-block gets only the rest of that block's text.
   */
  | {
      type: "delta";
      session: SessionId;
      agent: AgentId;
      id: string;
      kind: "message" | "thinking";
      text: string;
      parent?: CallId;
    };

/** `name` is the backend's own, such as `five_hour` or `seven_day`. `resetsAt` is in ms. */
export type LimitWindow = { name: string; usedPercent: number; resetsAt?: number };

export type Result =
  | { type: "done" }
  | { type: "sessions"; sessions: SessionInfo[] }
  | { type: "session"; session: SessionInfo }
  | { type: "prompted"; seq: number }
  | { type: "agent_options"; models: ModelOption[]; modes: Option[]; commands: Command[] };

/** A slash command the backend takes as a prompt, `name` without the slash. `argumentHint` such as `<file>`. */
export type Command = { name: string; description: string; argumentHint?: string };

/** `id` is what to send back. `name` and `description` are the backend's words, for a person. */
export type Option = { id: string; name: string; description: string };

/** `efforts`: the levels this model takes, empty when it has none. `resolved`: the model id it stands for, when `id` is an alias. */
/**
 * `overflow`: the backend lists it below its main choices. `badge`: a program it is offered under
 * ("CVP: Defense Access"). `note`: a short remark such as "Leaves Dec 17". `program`: offered only
 * through a program.
 */
export type ModelOption = Option & {
  efforts: string[];
  resolved?: string;
  overflow?: boolean;
  badge?: string;
  note?: string;
  program?: boolean;
};

export type SessionInfo = {
  id: SessionId;
  cwd: string;
  title: string;
  createdAt: number;
  /** When its last event was recorded. */
  updatedAt: number;
  /** `waiting`: it has a question open for a person. `model`, `effort` and `mode` are the latest recorded, absent when unknown. */
  agents: {
    agent: AgentId;
    backend: string;
    state: AgentState;
    waiting: boolean;
    model?: string;
    /** The backend's id for `model`, when it differs. */
    resolved?: string;
    effort?: string;
    mode?: string;
  }[];
};

export type ErrorCode =
  | "bad_request"
  | "unsupported"
  | "unknown_session"
  | "unknown_agent"
  | "unknown_ask"
  | "turn_running"
  | "no_turn"
  | "shutting_down"
  | "internal";
