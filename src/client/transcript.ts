import type { Actor, AgentId, AgentState, AskId, CallId, Choice, EndReason, Event, FileChange, Image, QueuedId, Usage } from "../protocol.ts";
import type { Update } from "./connection.ts";

export type Item =
  | { kind: "thinking" | "message"; id: string; text: string; done: boolean }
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
  | { kind: "question"; ask: AskId; call: CallId; title: string; choices: Choice[]; answer?: string | null };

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

  apply(update: Update): void {
    if (update.type === "event") return this.#event(update.event);
    const turn = this.#open(update.agent);
    if (!turn) return;
    let item = this.#partial.get(update.id);
    if (!item) {
      item = { kind: update.kind, id: update.id, text: "", done: false };
      this.#partial.set(update.id, item);
      this.#place(turn, item, update.parent);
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
        this.#place(turn, { kind: e.type, id: e.id, text: e.text, done: true }, e.parent);
        return;
      }
      case "tool_call": {
        const tool: Item & { kind: "tool" } = { kind: "tool", call: e.call, name: e.name, title: e.title, input: e.input, children: [] };
        this.#tools.set(e.call, tool);
        this.#place(turn, tool, e.parent);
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
        this.#questions.set(e.ask, question);
        turn.items.push(question);
        return;
      }
      case "cancel_requested":
        turn.cancelRequested = true;
        return;
      case "turn_ended": {
        for (const [id, partial] of this.#partial) if (this.#remove(turn.items, partial)) this.#partial.delete(id);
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
   * The turn that holds the tool a late subagent event belongs to. A subagent sent to the background
   * can still speak after the turn that started it has ended.
   */
  #late(e: Event): Turn | undefined {
    const parent = "parent" in e ? e.parent : undefined;
    const tool = parent === undefined ? undefined : this.#tools.get(parent);
    return tool && this.turns.findLast((t) => "agent" in e && t.agent === e.agent && this.#holds(t.items, tool));
  }

  #holds(items: Item[], target: Item): boolean {
    return items.some((i) => i === target || (i.kind === "tool" && this.#holds(i.children, target)));
  }

  #place(turn: Turn, item: Item, parent: CallId | undefined) {
    const tool = parent === undefined ? undefined : this.#tools.get(parent);
    (tool ? tool.children : turn.items).push(item);
  }

  #remove(items: Item[], target: Item): boolean {
    const at = items.indexOf(target);
    if (at !== -1) return items.splice(at, 1), true;
    return items.some((i) => i.kind === "tool" && this.#remove(i.children, target));
  }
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
