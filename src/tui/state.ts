import { profileLabel } from "./accounts.ts";
import type { AgentDefaults, Update } from "../client/connection.ts";
import { runningSubagents, Transcript, type AgentView, type Item } from "../client/transcript.ts";
import type { CoreInfo, Device, LimitWindow, Option, PendingDevice, Profile, SessionId, SessionInfo , WorkerInfo } from "../protocol.ts";
import { emptyEditor, type Editor } from "./editor.ts";
import type { Attachment } from "./attach.ts";
import type { ImageFile } from "./kitty.ts";
import type { JoinView } from "./join-view.ts";
import type { Settings } from "./settings.ts";
import type { Choices } from "./backend.ts";
import type { Effect, Menu, Offer, Panel } from "./types.ts";
import type { Segment } from "./defaults.ts";
import { holdCores, type CoreState } from "./cores.ts";

export type { Effect, Menu, Panel, PanelKind, PanelRow } from "./types.ts";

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
  /** Every subagent expanded, or collapsed, by the toggle for all. Absent: `[layout] subagentsOpen`. */
  subagentsOpen?: boolean;
  /** Where Up has walked to in this session's earlier prompts, and what was typed before. */
  history?: { at: number; draft: Editor };
};

export type { Landmark } from "../client/landmarks.ts";
import { landmarkOf, type Landmark } from "../client/landmarks.ts";

export type { DevicesView, SettingsView } from "./types.ts";
import type { DevicesView, SettingsView } from "./types.ts";

export type Graphics = {
  /** The terminal answered the kitty graphics query with Unicode placeholder support. */
  supported: boolean;
  cell: { width: number; height: number };
  /**
   * Each PNG's pixel size and version, read when its event arrives: from the file on the core's
   * machine, or from the bytes `read_image` brought, which it then also holds.
   */
  files: WeakMap<object, ImageFile>;
  /** False when the client is elsewhere: a picture is shown only once its bytes have come. */
  local?: boolean;
  /** Pictures brought by `read_image`, by their path on the core's machine, to open here. */
  fetched?: Map<string, ImageFile>;
};


/** `removed`: the computer no longer lets this device in. `waiting`: for its owner's approval. `refused`: otherwise. All dial again slowly. */
export type Connection = { state: "connecting" | "connected" | "lost" | "removed" | "waiting" | "refused"; retryAt?: number; reason?: string };

export type State = {
  /** Each core's own state, by key: the local core's is `LOCAL`. The fields `PER_CORE` names read the open core's. */
  cores: Map<string, CoreState>;
  /** The key of the core of the open session, or where a new one goes. */
  at: string;
  settings: Settings;
  size: { width: number; height: number };
  me: string;
  /** The connection is on the core's machine, so its paths are this machine's. True until a welcome says otherwise. */
  local: boolean;
  /** The paired core elsewhere this client shows, by the name it was stored under. */
  core?: string;
  /** The approved device this client connects as, when it is elsewhere. */
  device?: { id: string; name: string };
  cwd: string;
  home: string;
  sessions: SessionInfo[];
  views: Map<SessionId, SessionView>;
  /** The session shown. Undefined shows a new one, created in `newCwd` when the first prompt is sent. */
  open?: SessionId;
  newCwd: string;
  /** The worker the next new session runs on, by name, and the workers the core said are connected. */ newWorker?: string; workers?: WorkerInfo[]; reach?: "all" | "own"; ownPlaced?: boolean; machine?: string; gone?: WorkerInfo[]; guests?: Set<string>;
  editor: Editor;
  /** Pictures waiting to go with the next prompt, per session (`""` before there is one). */
  attachments: Map<string, Attachment[]>;
  sidebar: boolean;
  help: boolean;
  connection: Connection;
  /** `act`: a worker that joined, whose new session enter with an empty prompt starts. `toCopy`: text for the clipboard at the next frame. */
  notice?: { text: string; role: string; until: number; detail?: string; act?: { core: string; worker: string; root: string } }; toCopy?: string; lending?: { root: string; placed?: boolean; refused?: boolean; stop?(): void }; joinView?: JoinView; pairings?(): { name: string; addresses: string[] }[];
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
  /** What the UI could not use in the config file, listed on the settings screen. */
  configProblems: string[];
  /** The status line pill that has focus, after down from the prompt's last line. */
  barFocus?: Segment;
  /** The settings screen in the transcript's place, while open. */
  settingsView?: SettingsView;
  /** The devices screen, over the transcript like the settings screen. */
  devicesView?: DevicesView;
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
  /** Introductions that came, the first one shown over everything until it is answered. */
  offers?: Offer[];
  /** A session title being edited in its sidebar row. */
  renaming?: { session: SessionId; editor: Editor };
};

export function initialState(settings: Settings, size: State["size"], cwd: string, home: string): State {
  const local: CoreState = {
    me: "",
    local: true,
    cwd,
    home,
    sessions: [],
    views: new Map(),
    newCwd: cwd,
    connection: { state: "connecting" },
    graphics: { supported: false, cell: { width: 8, height: 16 }, files: new WeakMap() },
    limits: {},
    profileLimits: {},
    profiles: [],
    agentDefaults: {},
    choices: new Map(),
    modes: {},
  };
  const state = {
    settings,
    size,
    editor: emptyEditor(),
    attachments: new Map(),
    sidebar: settings.layout.sidebarShown,
    help: false,
    now: Date.now(),
    configProblems: [],
    helpTop: 0,
  } as unknown as State;
  return holdCores(state, local);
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
  const mark = landmarkOf(view.transcript, update.event);
  if (mark) view.marks.push(mark.kind === "profile" ? { ...mark, profile: profileLabel(state.profiles, mark.profile) } : mark);
}

/** A `session` push: the listing of one session, new or changed. */
export function applySession(state: State, info: SessionInfo) {
  const at = state.sessions.findIndex((s) => s.id === info.id);
  if (at === -1) state.sessions.push(info);
  else state.sessions[at] = info;
}

/** Subagents still running, as one in the background after its turn ended. */
export function busySubagents(view: SessionView | undefined): boolean {
  return !!view && view.transcript.turns.some((t) => runningSubagents(t.items).length > 0);
}

export function running(view: SessionView | undefined): boolean {
  return !!view?.transcript.turns.some((t) => !t.ended);
}

/** The first question still waiting for an answer. After its turn only a background subagent's waits. */
export function openQuestion(view: SessionView | undefined): (Item & { kind: "question" }) | undefined {
  for (const turn of view?.transcript.turns ?? []) {
    const found = findQuestion(turn.items);
    if (found && (!turn.ended || found.subagent !== undefined)) return found;
  }
  return undefined;
}

function findQuestion(items: Item[]): (Item & { kind: "question" }) | undefined {
  for (const item of items) {
    if (item.kind === "question" && item.answer === undefined) return item;
    if (item.kind === "tool" || item.kind === "subagent") {
      const inner = findQuestion(item.kind === "tool" ? item.children : item.items);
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
  if (states.includes("working") || states.includes("starting") || running(view) || busySubagents(view)) return "working";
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
/** Keeps the config file's problems for the settings screen and says so briefly. True when there are some. */
export function configProblems(state: State, problems: string[]): boolean {
  state.configProblems = problems;
  if (problems.length) notice(state, `the config file has ${problems.length === 1 ? "a problem" : `${problems.length} problems`}, /settings lists them`, "warn", 6000);
  return problems.length > 0;
}

export function applySettings(state: State, settings: Settings) {
  if (settings.layout.sidebarShown !== state.settings.layout.sidebarShown) state.sidebar = settings.layout.sidebarShown;
  state.settings = settings;
}
