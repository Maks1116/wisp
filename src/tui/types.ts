import type { ConfigEdit } from "../config-edit.ts";
import type { Change } from "./backend.ts";
import type { Target } from "./targets.ts";
import type { Action } from "./defaults.ts";
import type { AskId, SessionId } from "../protocol.ts";
import type { Editor } from "./editor.ts";

export type PanelKind = "model" | "mode" | "profile" | "slash" | "files" | "changes";

/** A row of the picker: `action` runs a wisp command, otherwise `id` is what is chosen. */
export type PanelRow = {
  id: string;
  label: string;
  description?: string;
  detail?: string;
  current?: boolean;
  action?: Action;
  /** A model's effort levels. */
  efforts?: string[];
  /** Short quiet words after the description, such as a model's badge and note. */
  tags?: string[];
  /** Listed below the main choices, under a heading. */
  overflow?: boolean;
  /** Shown dimmed, and not chosen: enter says why. */
  unavailable?: string;
  /** A folder in the file list. */
  dir?: boolean;
  /** A heading between rows: never selected or chosen. */
  heading?: boolean;
};

export type Panel = {
  kind: PanelKind;
  title: string;
  /** Undefined while the list is loading. */
  rows?: PanelRow[];
  selected: number;
  top: number;
  /** The prompt as it was before the picker took it over as its filter. */
  saved?: Editor;
  /** The file list's query, the `@` word without its `@`. Replies for any other are dropped. */
  query?: string;
  /** The effort level picked on the model picker, `default` for the backend's own. */
  effort?: string;
  /** Picks the `[agent]` default in the config file, not the open session's. */
  defaults?: boolean;
};

export type Menu = { x: number; y: number; target: Target; items: { action: Action; label: string }[]; selected: number };

export type Effect =
  | { kind: "prompt"; session?: SessionId; cwd: string; text: string }
  | { kind: "cancel"; session: SessionId }
  | { kind: "answer"; session: SessionId; ask: AskId; choice: string }
  | { kind: "open"; session: SessionId }
  | { kind: "rename"; session: SessionId; title: string }
  | { kind: "copy"; text: string }
  | { kind: "openFile"; path: string }
  | { kind: "load"; panel: PanelKind }
  | { kind: "configure"; change: Change; label: string }
  | { kind: "cycleMode" }
  | { kind: "unqueue"; session: SessionId; queued: string }
  | { kind: "runQueue"; session: SessionId }
  | { kind: "listFiles"; query: string }
  | { kind: "archive"; session: SessionId; archived: boolean }
  | { kind: "delete"; session: SessionId }
  | { kind: "listSessions"; archived: boolean }
  /** A new session started like `like` (its model, effort and mode), then opened. */
  | { kind: "create"; cwd: string; like: SessionId }
  | { kind: "coreInfo" }
  /** Edits to the UI's own tables of the config file, written here. */
  | { kind: "writeConfig"; edits: ConfigEdit[] }
  /** Edits to the core's tables, sent with `set_config` one by one. */
  | { kind: "setConfig"; edits: ConfigEdit[] }
  | { kind: "signIn"; profile: string; dir?: string }
  | { kind: "refreshProfile"; profile: string }
  | { kind: "suspend" }
  | { kind: "quit" };
