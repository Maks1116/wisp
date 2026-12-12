// What the transcript reducer builds: the items, turns and agents both clients draw.
import type { Actor, AgentId, AgentState, AskId, CallId, Choice, EndReason, Event, FileChange, Image, QueuedId, SubagentId, SubagentOutcome, SubagentUsage, Usage } from "../protocol.ts";

export type Item =
  | { kind: "thinking" | "message"; id: string; text: string; done: boolean; plain?: true }
  | {
      kind: "tool";
      call: CallId;
      name: string;
      title: string;
      input: unknown;
      /** `denied`: refused by a rule, mode or classifier without asking a person. */
      result?: { ok: boolean; text: string; images?: Image[]; denied?: { reason?: string }; change?: FileChange };
      children: Item[];
    }
  /** `subagent`: the subagent that asks, by id, when one does. The question still waits at the top of its turn. */
  | { kind: "question"; ask: AskId; call: CallId; title: string; choices: Choice[]; answer?: string | null; subagent?: SubagentId }
  | Subagent;

/**
 * A subagent and what it did, under the Agent call that started it, or the subagent that did.
 * `known`: a `subagent_started` came, so `description` is its own. `ended` once it stopped.
 */
export type Subagent = {
  kind: "subagent";
  id: SubagentId;
  known: boolean;
  description: string;
  type?: string;
  background?: boolean;
  call?: CallId;
  /** What the agent asked of it: the `prompt` of the Agent call that started it. */
  prompt?: string;
  /** When it started, as its `subagent_started` event says. */
  started?: number;
  items: Item[];
  ended?: { outcome: SubagentOutcome; message?: string; summary?: string; model?: string; usage?: SubagentUsage };
};

/** What an item holds inside it: a tool call's steps or a subagent's transcript. */
export function inner(item: Item): Item[] {
  return item.kind === "tool" ? item.children : item.kind === "subagent" ? item.items : [];
}

/** Subagents still running, nested ones included. */
export function runningSubagents(items: Item[]): Subagent[] {
  return items.flatMap((i) => [...(i.kind === "subagent" && !i.ended ? [i] : []), ...runningSubagents(inner(i))]);
}

export type Turn = {
  seq: number;
  agent: AgentId;
  by: Actor;
  prompt: string;
  /** The pictures sent with the prompt, stored beside the log. */
  images?: Image[];
  items: Item[];
  cancelRequested: boolean;
  ended?: { reason: EndReason; message?: string; usage?: Usage };
  /** The profile whose account finished the turn. Absent while it runs and in old logs. */
  profile?: string;
};

export type AgentView = {
  backend: string;
  state: AgentState;
  message?: string;
  model?: string;
  /** The backend's id for `model`, when it differs. */
  resolved?: string;
  /** The backend's name for `model`, when known. */
  modelName?: string;
  /** The effort chosen. Absent: the backend's default. */
  effort?: string;
  mode?: string;
  profile?: string;
  /** Tokens in the context after the last turn, the model's window, and where the backend compacts. */
  context?: { usedTokens: number; windowTokens: number; compactAt?: number };
  /** The last compaction, if any. */
  compacted?: { seq: number; auto: boolean; tokensBefore: number; tokensAfter?: number };
  usage: Usage;
  /** Prompts waiting for the running turn to end, oldest first. */
  queue: { queued: QueuedId; text: string; images?: Image[] }[];
};
