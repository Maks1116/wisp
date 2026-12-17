import type {
  Actor,
  AgentId,
  AgentState,
  AskId,
  AskQuestion,
  CallId,
  Choice,
  Event,
  Image,
  QueuedId,
  SubagentId,
} from "../protocol.ts";
import type { AgentChoice, Driver } from "./driver.ts";

/** One agent of a session as its log builds it, with what the running core adds. */
export type Agent = {
  id: AgentId;
  backend: string;
  state: AgentState;
  model?: string;
  resolved?: string;
  modelName?: string;
  effort?: string;
  mode?: string;
  /** What a person or the core chose, replayed from the log and applied at every start. */
  chosen: AgentChoice;
  turn: boolean;
  profile?: string;
  /** The prompt of the running or last turn, to run it again under another profile. */
  last?: { by: Actor; text: string; queued?: QueuedId; images?: Image[] };
  /** Profiles this prompt has tried. */
  tried: Set<string>;
  /** Who started the running or last turn, and what it has spent so far. */
  turnBy?: Actor;
  turnTokens: { input: number; output: number; cacheRead: number; cacheWrite: number };
  /** Why the core stopped the running turn: a guest over a limit. Said when it ends. */
  stopWhy?: string;
  /** Whether the running turn hit its profile's limit. */
  limitHit: boolean;
  /** The last context recorded, to skip a repeat. */
  context?: string;
  /** Prompts sent during a turn, oldest first, with who sent them. */
  queue: { queued: QueuedId; text: string; by: Actor; images?: Image[] }[];
  /** Open asks: their choices, and the questions of an agent's own question. */
  asks: Map<AskId, { choices: Choice[]; questions?: AskQuestion[] }>;
  /** Text streamed for blocks whose finished event has not come yet, by delta id. */
  partial: Map<string, { kind: "message" | "thinking"; text: string; parent?: CallId; subagent?: SubagentId }>;
  subagents: Set<SubagentId>;
  driver?: Driver;
};

export function newAgent(id: AgentId, backend: string): Agent {
  return {
    id,
    backend,
    state: "idle",
    chosen: {},
    turn: false,
    turnTokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    tried: new Set(),
    limitHit: false,
    queue: [],
    asks: new Map(),
    partial: new Map(),
    subagents: new Set(),
  };
}

/** Applies an event that names `agent` to it. Events of the session itself are the session's. */
export function trackAgent(agent: Agent, event: Event): void {
  switch (event.type) {
    case "subagent_started":
      agent.subagents.add(event.subagent);
      break;
    case "subagent_ended":
      agent.subagents.delete(event.subagent);
      break;
    case "agent_state":
      agent.state = event.state;
      break;
    case "agent_model": {
      agent.model = event.model;
      agent.resolved = event.resolved;
      agent.modelName = event.name;
      if (event.by.kind !== "agent") agent.chosen.model = event.model;
      break;
    }
    case "agent_effort": {
      agent.effort = event.effort ?? undefined;
      agent.chosen.effort = event.effort;
      break;
    }
    case "agent_ultracode":
      agent.chosen.ultracode = event.on;
      break;
    case "agent_profile": {
      agent.profile = event.profile;
      agent.chosen.profile = event.profile;
      break;
    }
    case "agent_folders":
      agent.chosen.folders = event.folders;
      break;
    case "agent_mode": {
      // Once someone chose a mode, the backend's own switches (leaving plan mode) are kept too.
      agent.mode = event.mode;
      if (event.by.kind !== "agent" || agent.chosen.mode !== undefined) agent.chosen.mode = event.mode;
      break;
    }
    case "prompt": {
      agent.turn = true;
      if (event.queued) agent.queue = agent.queue.filter((p) => p.queued !== event.queued);
      break;
    }
    case "prompt_queued":
      agent.queue.push({
        queued: event.queued,
        text: event.text,
        by: event.by,
        ...(event.images ? { images: event.images } : {}),
      });
      break;
    case "prompt_unqueued": {
      agent.queue = agent.queue.filter((p) => p.queued !== event.queued);
      break;
    }
    case "turn_ended":
      agent.turn = false;
      break;
    case "message":
    case "thinking":
      agent.partial.delete(event.id);
      break;
    case "asked":
      agent.asks.set(event.ask, { choices: event.choices, ...(event.questions ? { questions: event.questions } : {}) });
      break;
    case "answered":
      agent.asks.delete(event.ask);
      break;
  }
}

export function isRunning(state: AgentState): boolean {
  return state === "starting" || state === "ready" || state === "working";
}
