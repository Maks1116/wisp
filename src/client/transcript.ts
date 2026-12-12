import type { Actor, AgentId, AgentState, AskId, CallId, Choice, EndReason, Event, FileChange, Image, QueuedId, SubagentId, SubagentOutcome, SubagentUsage, Usage } from "../protocol.ts";
import type { Update } from "./lines.ts";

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
  queue: { queued: QueuedId; text: string }[];
};

/** Folds a session's events, and the deltas between them, into what a face renders. */
export class Transcript {
  cwd = "";
  title = "";
  turns: Turn[] = [];
  agents: Record<AgentId, AgentView> = {};
  archived = false;
  /** Lines added and removed per file by edits and writes, in the order files were first changed. */
  files: Record<string, { added: number; removed: number }> = {};
  #partial = new Map<string, Item & { kind: "thinking" | "message" }>();
  #tools = new Map<CallId, Item & { kind: "tool" }>();
  #questions = new Map<AskId, Item & { kind: "question" }>();
  #subagents = new Map<string, Subagent>();
  #streaming = new Set<string>();

  apply(update: Update): void {
    if (update.type === "event") return this.#event(update.event);
    let item = this.#partial.get(update.id);
    if (!item) {
      const turn = this.#open(update.agent) ?? this.#late(update);
      if (!turn) return;
      item = { kind: update.kind, id: update.id, text: "", done: false };
      this.#partial.set(update.id, item);
      if (update.subagent !== undefined) this.#streaming.add(update.id);
      this.#put(turn, item, update.agent, update.parent, update.subagent);
    }
    item.text += update.text;
  }

  #event(e: Event): void {
    if (e.type === "tool_result" && e.change) {
      const file = this.files[e.change.path] ?? { added: 0, removed: 0 };
      this.files[e.change.path] = { added: file.added + e.change.added, removed: file.removed + e.change.removed };
    }
    switch (e.type) {
      case "session_created":
        this.cwd = e.cwd;
        this.title = e.title;
        return;
      case "agent_added":
        this.agents[e.agent] = { backend: e.backend, state: "idle", profile: "default", usage: emptyUsage(), queue: [] };
        return;
      case "agent_state":
        this.agents[e.agent] = { ...this.agents[e.agent]!, state: e.state, message: e.message };
        return;
      case "agent_context":
        this.agents[e.agent] = {
          ...this.agents[e.agent]!,
          context: { usedTokens: e.usedTokens, windowTokens: e.windowTokens, ...(e.compactAt ? { compactAt: e.compactAt } : {}) },
        };
        return;
      case "agent_model":
        this.agents[e.agent] = { ...this.agents[e.agent]!, model: e.model, resolved: e.resolved, modelName: e.name };
        return;
      case "agent_effort":
        this.agents[e.agent] = { ...this.agents[e.agent]!, effort: e.effort ?? undefined };
        return;
      case "agent_mode":
        this.agents[e.agent] = { ...this.agents[e.agent]!, mode: e.mode };
        return;
      case "agent_profile":
        this.agents[e.agent] = { ...this.agents[e.agent]!, profile: e.profile };
        return;
      case "compacted":
        this.agents[e.agent] = {
          ...this.agents[e.agent]!,
          compacted: { seq: e.seq, auto: e.auto, tokensBefore: e.tokensBefore, ...(e.tokensAfter ? { tokensAfter: e.tokensAfter } : {}) },
        };
        return;
      case "prompt_queued":
        this.#queue(e.agent, (q) => [...q, { queued: e.queued, text: e.text }]);
        return;
      case "prompt_unqueued":
        this.#queue(e.agent, (q) => q.filter((p) => p.queued !== e.queued));
        return;
      case "session_archived":
        this.archived = e.archived;
        return;
      case "prompt":
        if (e.queued) this.#queue(e.agent, (q) => q.filter((p) => p.queued !== e.queued));
        this.turns.push({ seq: e.seq, agent: e.agent, by: e.by, prompt: e.text, items: [], cancelRequested: false });
        return;
      case "answered": {
        const question = this.#questions.get(e.ask);
        if (question) question.answer = e.choice;
        return;
      }
      case "session_titled":
        this.title = e.title;
        return;
    }
    const turn = this.#open(e.agent) ?? this.#late(e);
    if (!turn) return;
    switch (e.type) {
      case "thinking":
      case "message": {
        const partial = this.#partial.get(e.id);
        if (partial) this.#remove(turn.items, partial);
        this.#partial.delete(e.id);
        this.#streaming.delete(e.id);
        this.#put(turn, { kind: e.type, id: e.id, text: e.text, done: true, ...(e.type === "message" && e.plain ? { plain: true as const } : {}) }, e.agent, e.parent, e.subagent);
        return;
      }
      case "tool_call": {
        const tool: Item & { kind: "tool" } = { kind: "tool", call: e.call, name: e.name, title: e.title, input: e.input, children: [] };
        this.#tools.set(e.call, tool);
        this.#put(turn, tool, e.agent, e.parent, e.subagent);
        return;
      }
      case "tool_result": {
        const tool = this.#tools.get(e.call);
        if (tool)
          tool.result = {
            ok: e.ok,
            text: e.text,
            ...(e.images ? { images: e.images } : {}),
            ...(e.denied ? { denied: e.denied } : {}),
            ...(e.change ? { change: e.change } : {}),
          };
        return;
      }
      case "asked": {
        const question: Item & { kind: "question" } = { kind: "question", ask: e.ask, call: e.call, title: e.title, choices: e.choices };
        if (e.subagent !== undefined) {
          question.subagent = e.subagent;
          this.#subagent(turn, e.agent, e.subagent);
        }
        this.#questions.set(e.ask, question);
        turn.items.push(question);
        return;
      }
      case "subagent_started": {
        const sub = this.#subagent(turn, e.agent, e.subagent);
        Object.assign(sub, { known: true, started: e.at, description: e.description, ...(e.kind ? { type: e.kind } : {}), ...(e.background ? { background: true } : {}), ...(e.call ? { call: e.call } : {}) });
        const asked = e.call ? (this.#tools.get(e.call)?.input as { prompt?: unknown } | undefined)?.prompt : undefined;
        if (typeof asked === "string" && asked.trim()) sub.prompt = asked;
        const home = this.#home(turn, e.agent, e.call, e.parent);
        if (!home.includes(sub)) {
          this.#remove(turn.items, sub);
          home.push(sub);
        }
        return;
      }
      case "subagent_ended": {
        const sub = this.#subagent(turn, e.agent, e.subagent);
        sub.ended = { outcome: e.outcome, ...pick(e, ["message", "summary", "model", "usage"]) };
        for (const [id, partial] of this.#partial) if (this.#streaming.has(id) && this.#remove(sub.items, partial)) this.#partial.delete(id);
        return;
      }
      case "cancel_requested":
        turn.cancelRequested = true;
        return;
      case "turn_ended": {
        for (const [id, partial] of this.#partial) if (!this.#streaming.has(id) && this.#remove(turn.items, partial)) this.#partial.delete(id);
        turn.ended = { reason: e.reason, message: e.message, usage: e.usage };
        if (e.profile) turn.profile = e.profile;
        const agent = this.agents[e.agent];
        if (agent && e.usage) agent.usage = addUsage(agent.usage, e.usage);
        return;
      }
    }
  }

  #queue(agent: AgentId, change: (queue: AgentView["queue"]) => AgentView["queue"]) {
    const view = this.agents[agent];
    if (view) this.agents[agent] = { ...view, queue: change(view.queue) };
  }

  #open(agent: AgentId): Turn | undefined {
    const turn = this.turns.findLast((t) => t.agent === agent);
    return turn && !turn.ended ? turn : undefined;
  }

  /**
   * The turn that holds what a late event belongs to: its subagent, or the tool it hangs under. A
   * subagent in the background can still speak after the turn that started it has ended. One never
   * seen before goes to the agent's last turn.
   */
  #late(e: { agent?: AgentId; parent?: CallId; subagent?: SubagentId; type: string }): Turn | undefined {
    if (e.agent === undefined) return undefined;
    const sub = e.subagent === undefined ? undefined : this.#subagents.get(key(e.agent, e.subagent));
    const tool = e.parent === undefined ? undefined : this.#tools.get(e.parent);
    const held = sub ?? tool;
    if (held) return this.turns.findLast((t) => t.agent === e.agent && this.#holds(t.items, held));
    return e.subagent === undefined ? undefined : this.turns.findLast((t) => t.agent === e.agent);
  }

  #holds(items: Item[], target: Item): boolean {
    return items.some((i) => i === target || this.#holds(inner(i), target));
  }

  /** An item goes into its subagent, else under the tool it names, else into the turn. */
  #put(turn: Turn, item: Item, agent: AgentId, parent: CallId | undefined, subagent: SubagentId | undefined) {
    if (subagent !== undefined) return void this.#subagent(turn, agent, subagent, parent).items.push(item);
    const tool = parent === undefined ? undefined : this.#tools.get(parent);
    (tool ? tool.children : turn.items).push(item);
  }

  /** The subagent by id. One not started yet is made in place, under the call named if there is one. */
  #subagent(turn: Turn, agent: AgentId, id: SubagentId, call?: CallId): Subagent {
    let sub = this.#subagents.get(key(agent, id));
    if (!sub) {
      sub = { kind: "subagent", id, known: false, description: "", items: [] };
      this.#subagents.set(key(agent, id), sub);
      this.#home(turn, agent, call).push(sub);
    }
    return sub;
  }

  /** Where a subagent hangs: under its Agent call, else in the subagent that started it, else the turn. */
  #home(turn: Turn, agent: AgentId, call?: CallId, parent?: SubagentId): Item[] {
    const tool = call === undefined ? undefined : this.#tools.get(call);
    if (tool) return tool.children;
    const up = parent === undefined ? undefined : this.#subagents.get(key(agent, parent));
    return up ? up.items : turn.items;
  }

  #remove(items: Item[], target: Item): boolean {
    const at = items.indexOf(target);
    if (at !== -1) return items.splice(at, 1), true;
    return items.some((i) => this.#remove(inner(i), target));
  }
}

const key = (agent: AgentId, id: SubagentId) => `${agent}\u0000${id}`;

function pick<T extends object, K extends keyof T>(from: T, keys: K[]): Partial<Pick<T, K>> {
  const out: Partial<Pick<T, K>> = {};
  for (const k of keys) if (from[k] !== undefined) out[k] = from[k];
  return out;
}

function emptyUsage(): Usage {
  return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costUsd: 0, durationMs: 0 };
}

function addUsage(a: Usage, b: Usage): Usage {
  return {
    input: a.input + b.input,
    output: a.output + b.output,
    cacheRead: a.cacheRead + b.cacheRead,
    cacheWrite: a.cacheWrite + b.cacheWrite,
    costUsd: (a.costUsd ?? 0) + (b.costUsd ?? 0),
    durationMs: a.durationMs + b.durationMs,
  };
}
