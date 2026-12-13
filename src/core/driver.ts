import type { ProfileSpec } from "./profiles.ts";
import type { WorkChange, WorkTool } from "../protocol.ts";
import type { AgentId, AskId, CallId, SubagentId, Command, EventBody, Image, LimitWindow, ModelOption, Option, SessionId } from "../protocol.ts";

type WithoutAgent<T> = T extends unknown ? Omit<T, "agent"> : never;

/** What a driver reports: event bodies for its own agent, minus what the session records itself. */
export type DriverOutput =
  | WithoutAgent<
      Extract<
        EventBody,
        {
          type:
            | "agent_state"
            | "agent_model"
            | "agent_mode"
            | "agent_context"
            | "compacted"
            | "thinking"
            | "message"
            | "tool_call"
            | "tool_result"
            | "asked"
            | "turn_ended"
            | "subagent_started"
            | "subagent_ended";
        }
      >
    >
  | { type: "delta"; id: string; kind: "message" | "thinking"; text: string; parent?: CallId; subagent?: SubagentId }
  /** How the profile stands against its limit, each time the backend tells. */
  | { type: "limit_status"; rejected: boolean; resetsAt?: number }
  /** The conversation could not be carried to another profile. The next turn starts fresh. */
  | { type: "fresh"; reason: string }
  /** The backend started a turn on its own, for example because a background task finished. */
  | { type: "woke"; text: string }
  /** A title the backend made up for the conversation. The session decides whether to use it. */
  | { type: "title"; title: string }
  /** The account's usage limits as the backend reports them: every window it knows, not stored. */
  | { type: "limits"; windows: LimitWindow[] };

/** What a person or the config chose for an agent. A key left out is not chosen. `effort: null` is the backend's default. */
/**
 * What a backend says a prompt runs with when nothing is chosen, asked without a turn: its models
 * (id, name, the id it resolves to), the model id in force, and the permission mode in force.
 */
export type Baseline = { models: { id: string; name: string; resolved?: string }[]; model: string; mode?: string };

export type AgentChoice = { model?: string; effort?: string | null; mode?: string; profile?: string };

export type DriverContext = {
  session: SessionId;
  agent: AgentId;
  cwd: string;
  /** Folder for files the driver stores beside the log (tool images). */
  blobs: string;
  /** The backend's own conversation id from an earlier core, if one was remembered. */
  resume?: string;
  /** Applied whenever the backend process starts. */
  chosen: AgentChoice;
  remember(resume: string): void;
  emit(out: DriverOutput): void;
  /** A profile's folder by id, as the config last named it, including one removed since. */
  profileSpec?(id: string): ProfileSpec | undefined;
  /**
   * Remote hands: every tool runs on this worker, and `cwd` is a path there. `reach`: `own` for a
   * guest's machine, whose session loads nothing of the owner's (claude-worker.ts). `scratch` is an empty
   * folder here for the backend's own working directory. `call` always resolves.
   */
  worker?: { name: string; os: string; shell?: string; scratch: string; reach: "all" | "own"; call(tool: WorkTool, input: Record<string, unknown>): Promise<{ ok: boolean; text: string; change?: WorkChange }> };
};

/** The session's view of one agent's backend. The driver starts its process on the first prompt. */
export type Driver = {
  /** `images`: pictures stored beside the log, sent before the text. */
  prompt(text: string, images?: Image[]): void;
  answer(ask: AskId, choice: string): void;
  cancel(): void;
  /** What the agent can be set to. May start something to ask, but never a model turn. */
  options(): Promise<{ models: ModelOption[]; modes: Option[]; commands: Command[] }>;
  /**
   * Applies a choice to the running process, if any, and to every later start. Resolves with what
   * is in effect, which can differ from what was asked. Rejects when the backend refuses.
   */
  configure(change: AgentChoice): Promise<AgentChoice>;
  /** Ends the process. Nothing is emitted once it resolves. */
  stop(): Promise<void>;
};

export type DriverFactory = (backend: string, ctx: DriverContext) => Driver;
