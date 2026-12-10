import type { AgentId, AskId, CallId, EventBody, LimitWindow, SessionId } from "../protocol.ts";

type WithoutAgent<T> = T extends unknown ? Omit<T, "agent"> : never;

/** What a driver reports: event bodies for its own agent, minus what the session records itself. */
export type DriverOutput =
  | WithoutAgent<
      Extract<
        EventBody,
        { type: "agent_state" | "agent_model" | "agent_context" | "thinking" | "message" | "tool_call" | "tool_result" | "asked" | "turn_ended" }
      >
    >
  | { type: "delta"; id: string; kind: "message" | "thinking"; text: string; parent?: CallId }
  /** A title the backend made up for the conversation; the session decides whether to use it. */
  | { type: "title"; title: string }
  /** The account's usage limits as the backend reports them: every window it knows, not stored. */
  | { type: "limits"; windows: LimitWindow[] };

export type DriverContext = {
  session: SessionId;
  agent: AgentId;
  cwd: string;
  /** Folder for files the driver stores beside the log (tool images). */
  blobs: string;
  /** The backend's own conversation id from an earlier core, if one was remembered. */
  resume?: string;
  remember(resume: string): void;
  emit(out: DriverOutput): void;
};

/** The session's view of one agent's backend. The driver starts its process on the first prompt. */
export type Driver = {
  prompt(text: string): void;
  answer(ask: AskId, choice: string): void;
  cancel(): void;
  /** Ends the process; nothing is emitted once it resolves. */
  stop(): Promise<void>;
};

export type DriverFactory = (backend: string, ctx: DriverContext) => Driver;
