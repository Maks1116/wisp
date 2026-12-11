import { profileLabel } from "./accounts.ts";
import type { ConfigEdit } from "./config-write.ts";
import type { AgentDefaults, Update } from "../client/connection.ts";
import { Transcript, type AgentView, type Item } from "../client/transcript.ts";
import type { AskId, CoreInfo, LimitWindow, Option, Profile, SessionId, SessionInfo } from "../protocol.ts";
import { emptyEditor, type Editor } from "./editor.ts";
import type { ImageFile } from "./kitty.ts";
import type { Settings } from "./settings.ts";
import type { Change, Choices } from "./backend.ts";
import type { Target } from "./targets.ts";
import type { Action } from "./defaults.ts";

export type Scroll = { follow: boolean; top: number; seen: number };

export type SessionView = {
  transcript: Transcript;
  lastSeq: number;
  scroll: Scroll;
  /** Tool calls and thinking blocks shown in full, by call or block id. */
  expanded: Set<string>;
  /** Tool calls whose children (a subagent's steps) are folded away. */
  folded: Set<string>;
  /** Expanded tool calls shown in full, past the line cap. */
  full: Set<string>;
  /** Compactions, switches the core made and fresh starts, at the turn and top-level item they came after. */
  marks: Landmark[];
  /** Where Up has walked to in this session's earlier prompts, and what was typed before. */
  history?: { at: number; draft: Editor };
};

/** `turn`: the seq of the turn it happened in. `at`: how many of that turn's items came before it. */
export type Landmark = { turn: number; at: number } & (
  | { kind: "compacted"; auto: boolean; tokensBefore: number; tokensAfter?: number }
  | { kind: "profile"; profile: string; reason: string }
  | { kind: "fresh"; reason: string }
);

export type Graphics = {
  /** The terminal answered the kitty graphics query with Unicode placeholder support. */
  supported: boolean;
  cell: { width: number; height: number };
  /** Each PNG's pixel size and version (size and mtime), read when its tool result arrives. */
  files: WeakMap<object, ImageFile>;
};

export type SettingsView = {
  /** The core's answer to `core_info`. Absent while it is asked. */
  info?: CoreInfo;
  error?: string;
  /** The id of the row selected. */
  selected?: string;
  top: number;
  /** A change that could not be written, or a command to run, said by hand. */
  hint?: string;
  /** A value being typed in place: an account's name, a label or a number. */
  input?: { id: string; kind: "name" | "label" | "number"; editor: Editor };
  /** The profile whose removal waits for y or n. */
  confirm?: string;
  /** A profile just added, offered to sign in. */
  offer?: { profile: string; dir: string };
};

export type Connection = { state: "connecting" | "connected" | "lost"; retryAt?: number };

export type State = {
  settings: Settings;
  size: { width: number; height: number };
  me: string;
  cwd: string;
  home: string;
  sessions: SessionInfo[];
  views: Map<SessionId, SessionView>;
  /** The session shown. Undefined shows a new one, created in `newCwd` when the first prompt is sent. */
  open?: SessionId;
  newCwd: string;
  editor: Editor;
  sidebar: boolean;
  help: boolean;
  connection: Connection;
  notice?: { text: string; role: string; until: number; detail?: string };
  quitArmed?: number;
  now: number;
  graphics: Graphics;
  /** The latest usage limits per backend, as the core pushed them. */
  limits: Record<string, LimitWindow[]>;
  /** The latest usage limits per account profile. */
  profileLimits: Record<string, LimitWindow[]>;
  /** The core's account profiles, from the welcome, refreshed by each options reply. */
  profiles: Profile[];
  /** Per backend, what a prompt in a new session would run with, for the empty state. */
  agentDefaults: Record<string, AgentDefaults>;
  /** The first sidebar row shown once the wheel moved it. Undefined keeps the open session in view. */
  sidebarTop?: number;
  helpTop: number;
  /** The right-click menu, while open: it takes every key and click. */
  menu?: Menu;
  /** The core runs another build than this UI: it was started before an update. */
  staleCore?: boolean;
  /** The picker under the prompt box, while open. */
  panel?: Panel;
  /** The settings screen in the transcript's place, while open. */
  settingsView?: SettingsView;
  /** A `/` prompt whose command list was closed: it stays closed until the text changes. */
  slashDismissed?: string;
  /** What each session's agent can be set to, once a picker asked. */
  choices: Map<SessionId, Choices>;
  /** Each backend's permission modes, from the core's welcome. */
  modes: Record<string, Option[]>;
  /** A session whose sidebar row asks to confirm its deletion. */
  deleting?: SessionId;
  /** Archived sessions are listed, dimmed. */
  showArchived?: boolean;
  /** An `@` word whose file list was closed: it stays closed until the word changes. */
  mentionDismissed?: string;
  /** A session title being edited in its sidebar row. */
  renaming?: { session: SessionId; editor: Editor };
};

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
  | { kind: "writeConfig"; edits: ConfigEdit[] }
  | { kind: "signIn"; profile: string; dir?: string }
  | { kind: "refreshProfile"; profile: string }
  | { kind: "suspend" }
  | { kind: "quit" };

export function initialState(settings: Settings, size: State["size"], cwd: string, home: string): State {
  return {
    settings,
    size,
    me: "",
    cwd,
    home,
    sessions: [],
    views: new Map(),
    newCwd: cwd,
    editor: emptyEditor(),
    sidebar: settings.layout.sidebarShown,
    help: false,
    connection: { state: "connecting" },
    now: Date.now(),
    graphics: { supported: false, cell: { width: 8, height: 16 }, files: new WeakMap() },
    limits: {},
    profileLimits: {},
    profiles: [],
    agentDefaults: {},
    helpTop: 0,
    choices: new Map(),
    modes: {},
  };
}

export function viewOf(state: State, session: SessionId): SessionView {
  let view = state.views.get(session);
  if (!view) {
    view = { transcript: new Transcript(), lastSeq: -1, scroll: { follow: true, top: 0, seen: 0 }, expanded: new Set(), folded: new Set(), full: new Set(), marks: [] };
    state.views.set(session, view);
  }
  return view;
}

export function openView(state: State): SessionView | undefined {
  return state.open === undefined ? undefined : state.views.get(state.open);
}

/** The permission modes of the open session's backend, or of the only backend when none is open. */
export function modesOf(state: State): Option[] {
  const backend = openAgent(state)?.backend ?? Object.keys(state.modes)[0];
  return backend ? (state.modes[backend] ?? []) : [];
}

/** The open session's agent, while it has one. */
/** What a picker marks as current: the `[agent]` defaults for a defaults picker, else the open agent. */
export function pickerAgent(state: State): Partial<AgentView> | undefined {
  const d = state.panel?.defaults ? state.settingsView?.info?.defaults : undefined;
  if (!d) return openAgent(state);
  return { model: d.model, effort: d.effort ?? undefined, mode: d.mode, profile: d.profile ?? "default" };
}

/** The open session's agent, else what a prompt in a new session would run with, once the core said. */
export function openAgent(state: State): AgentView | undefined {
  const view = openView(state);
  const agent = view ? Object.values(view.transcript.agents)[0] : undefined;
  if (agent) return agent;
  const d = state.agentDefaults.claude ?? Object.values(state.agentDefaults)[0];
  if (!d) return undefined;
  const { type: _, ...known } = d;
  return { ...known, state: "idle", usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, durationMs: 0 }, queue: [] };
}

export function applyUpdate(state: State, session: SessionId, update: Update) {
  const view = viewOf(state, session);
  if (update.type === "event") {
    if (update.event.seq <= view.lastSeq) return;
    view.lastSeq = update.event.seq;
  }
  view.transcript.apply(update);
  if (update.type !== "event") return;
  const e = update.event;
  if (e.type !== "compacted" && e.type !== "agent_fresh" && !(e.type === "agent_profile" && e.reason)) return;
  const turn = view.transcript.turns.findLast((t) => t.agent === e.agent);
  const at = { turn: turn?.seq ?? -1, at: turn?.items.length ?? 0 };
  if (e.type === "compacted") view.marks.push({ ...at, kind: "compacted", auto: e.auto, tokensBefore: e.tokensBefore, ...(e.tokensAfter ? { tokensAfter: e.tokensAfter } : {}) });
  else if (e.type === "agent_fresh") view.marks.push({ ...at, kind: "fresh", reason: e.reason });
  else if (e.type === "agent_profile") view.marks.push({ ...at, kind: "profile", profile: profileLabel(state.profiles, e.profile), reason: e.reason ?? "" });
}

/** A `session` push: the listing of one session, new or changed. */
export function applySession(state: State, info: SessionInfo) {
  const at = state.sessions.findIndex((s) => s.id === info.id);
  if (at === -1) state.sessions.push(info);
  else state.sessions[at] = info;
}

export function running(view: SessionView | undefined): boolean {
  return !!view?.transcript.turns.some((t) => !t.ended);
}

/** The first question still waiting for an answer. */
export function openQuestion(view: SessionView | undefined): (Item & { kind: "question" }) | undefined {
  for (const turn of view?.transcript.turns ?? []) {
    if (turn.ended) continue;
    const found = findQuestion(turn.items);
    if (found) return found;
  }
  return undefined;
}

function findQuestion(items: Item[]): (Item & { kind: "question" }) | undefined {
  for (const item of items) {
    if (item.kind === "question" && item.answer === undefined) return item;
    if (item.kind === "tool") {
      const inner = findQuestion(item.children);
      if (inner) return inner;
    }
  }
  return undefined;
}

export type Mark = "working" | "waiting" | "failed" | "idle";

export function markOf(state: State, info: SessionInfo): Mark {
  const view = state.views.get(info.id);
  if (info.agents.some((a) => a.waiting || a.state === "needs_login") || openQuestion(view)) return "waiting";
  const states = info.agents.map((a) => a.state);
  if (states.includes("failed")) return "failed";
  if (states.includes("working") || states.includes("starting") || running(view)) return "working";
  return "idle";
}

/**
 * Sessions in the sidebar's order: grouped by folder, newest created first, so a busy session does
 * not jump. An untitled one never had a prompt, so it is left out unless it is open.
 */
export function ordered(state: State): { cwd: string; sessions: SessionInfo[] }[] {
  const groups = new Map<string, SessionInfo[]>();
  const listed = state.sessions.filter((s) => s.id === state.open || (titleOf(state, s) && (!s.archived || state.showArchived)));
  for (const s of listed.sort((a, b) => b.createdAt - a.createdAt)) groups.set(s.cwd, [...(groups.get(s.cwd) ?? []), s]);
  return [...groups].map(([cwd, sessions]) => ({ cwd, sessions }));
}

/** A short message in the status line, with an optional `detail` shown dim after it. */
export function notice(state: State, text: string, role = "textDim", ms = 4000, detail?: string) {
  state.notice = { text, role, until: state.now + ms, ...(detail ? { detail } : {}) };
}

/** The session's title, or "" until the core or a person titles it. */
export function titleOf(state: State, info: SessionInfo): string {
  return info.title || state.views.get(info.id)?.transcript.title || "";
}

/** New settings from a reloaded file. A changed `sidebarShown` applies at once. */
export function applySettings(state: State, settings: Settings) {
  if (settings.layout.sidebarShown !== state.settings.layout.sidebarShown) state.sidebar = settings.layout.sidebarShown;
  state.settings = settings;
}
