import { INVITE_ROWS, makeInvite } from "./invite.ts";
import { offered } from "./reach.ts";
import type { Action } from "./defaults.ts";
import * as ed from "./editor.ts";
import { chord, type Input, type Key } from "./keys.ts";
import type { Change } from "./backend.ts";
import { changesRows, showChange } from "./changes.ts";
import { dismissMention, insertMention } from "./mentions.ts";
import { profileRows } from "./pickers.ts";
import type { ConfigEdit } from "../config-edit.ts";
import { configWrites } from "./config-owner.ts";
import { pickWorker, workerRows } from "./workers.ts";
import { openOverview, overviewKey, overviewRows, showSubagent } from "./overview.ts";
import { overviewLayout } from "./views/overview.ts";
import { notice, openView, pickerAgent, type Effect, type PanelKind, type PanelRow, type State } from "./state.ts";

/** The effort row's stand-in for `null`, the backend's own level. */
export const DEFAULT_EFFORT = "default";

/** wisp's own slash commands, listed before the backend's. */
export const WISP_COMMANDS: { name: string; description: string; action: Action }[] = [
  { name: "/model", description: "pick the model and its effort", action: "modelPicker" },
  { name: "/mode", description: "pick the permission mode", action: "modePicker" },
  { name: "/profile", description: "pick the account profile", action: "profilePicker" },
  { name: "/rename", description: "rename this session", action: "rename" },
  { name: "/new", description: "start a new session in this folder", action: "newSession" },
  { name: "/join", description: "join another computer with an invite", action: "join" },
  { name: "/invite", description: "a ticket for another machine to lend a folder", action: "invite" },
  { name: "/worker", description: "pick this machine or a worker for the next new session", action: "pickWorker" },
  { name: "/clear", description: "start a fresh session here with the same model and mode", action: "clearSession" },
  { name: "/keys", description: "show the key bindings", action: "help" },
  { name: "/settings", description: "accounts, defaults and the interface", action: "settings" },
  { name: "/devices", description: "paired devices, and pairing a new one", action: "devices" },
  { name: "/sidebar", description: "show or hide the sidebar", action: "toggleSidebar" },
  { name: "/quit", description: "leave wisp while the core keeps running", action: "quitIfEmpty" },
  { name: "/exit", description: "leave wisp while the core keeps running", action: "quitIfEmpty" },
  { name: "/changes", description: "list the files this session changed", action: "changes" },
  { name: "/archive", description: "archive this session, hidden from the list", action: "archive" },
  { name: "/archived", description: "show or hide archived sessions", action: "toggleArchived" },
  { name: "/delete", description: "delete this session, after asking", action: "deleteSession" },
];

const TITLES: Record<PanelKind, string> = { model: "Model", mode: "Permission mode", profile: "Profile", slash: "Commands", files: "Files", changes: "Changes", subagents: "Subagents", worker: "Where the next session runs", invite: "Who the invite is for" };

/** Opens a picker under the prompt box. The prompt is kept and becomes the filter until it closes. */
export function openPanel(state: State, kind: PanelKind, effects: Effect[], defaults = false) {
  if (kind === "subagents") return void openOverview(state);
  const saved = kind === "slash" ? undefined : state.editor;
  if (kind !== "slash") state.editor = ed.emptyEditor();
  const rows = kind === "slash" ? slashRows(state) : kind === "changes" ? changesRows(state) : kind === "profile" ? profileRows(state) : kind === "worker" ? workerRows(state) : kind === "invite" ? INVITE_ROWS : undefined;
  state.panel = { kind, title: defaults ? `Default ${TITLES[kind].toLowerCase()}` : TITLES[kind], rows, selected: 0, top: 0, saved, ...(defaults ? { defaults } : {}) };
  if (kind === "profile") state.panel.rows = profileRows(state);
  if (kind === "model" || kind === "mode" || kind === "profile" || kind === "slash") effects.push({ kind: "load", panel: kind });
  if (kind === "profile") state.panel.selected = Math.max(0, state.panel.rows!.findIndex((r) => r.current));
}

export function slashRows(state: State): PanelRow[] {
  return [
    ...WISP_COMMANDS.filter((c) => offered(state, c.action)).map((c) => ({ id: c.name, label: c.name, description: c.description, action: c.action })),
    ...((state.open && state.choices.get(state.open)?.commands) || []).filter((c) => !WISP_COMMANDS.some((w) => w.name === `/${c.name}`)).map((c) => ({ id: `/${c.name}`, label: `/${c.name}`, description: c.description })),
  ];
}

export function closePanel(state: State) {
  const panel = state.panel;
  if (!panel) return;
  if (panel.saved) state.editor = panel.saved;
  state.panel = undefined;
}

/**
 * The rows the filter leaves: those whose label starts with it first, then those containing it.
 * Unfiltered, a dim heading comes before the rows the backend lists below its main choices.
 */
export function shownRows(state: State): PanelRow[] {
  const panel = state.panel;
  if (!panel?.rows) return [];
  if (panel.kind === "files") return panel.rows;
  const text = state.editor.text.toLowerCase();
  const filter = panel.kind === "slash" ? text.slice(1) : text.trim();
  if (!filter) {
    const at = panel.rows.findIndex((r) => r.overflow);
    if (at === -1) return panel.rows;
    return [...panel.rows.slice(0, at), { id: "", label: state.settings.strings.olderModels, heading: true }, ...panel.rows.slice(at)];
  }
  const name = (r: PanelRow) => (panel.kind === "slash" ? r.label.slice(1) : r.label).toLowerCase();
  const starts = panel.rows.filter((r) => name(r).startsWith(filter));
  const described = (r: PanelRow) => panel.kind !== "slash" && (r.id.toLowerCase().includes(filter) || !!r.description?.toLowerCase().includes(filter));
  const contains = panel.rows.filter((r) => !starts.includes(r) && (name(r).includes(filter) || described(r)));
  return [...starts, ...contains];
}

/** Rows the panel shows at once, and the first one shown, keeping the selection in view. */
export function panelWindow(state: State): { rows: PanelRow[]; top: number; visible: number } {
  const panel = state.panel!;
  if (panel.kind === "subagents") return { rows: [], top: panel.top, visible: overviewLayout(state).body };
  const rows = shownRows(state);
  const visible = Math.max(1, Math.min(state.settings.layout.panelMaxRows, rows.length || 1));
  panel.selected = step(rows, Math.max(0, Math.min(panel.selected, rows.length - 1)), 0);
  panel.top = Math.max(0, Math.min(panel.top, rows.length - visible));
  if (panel.selected < panel.top) panel.top = panel.selected;
  if (panel.selected >= panel.top + visible) panel.top = panel.selected - visible + 1;
  return { rows, top: panel.top, visible };
}

/**
 * Keys while a picker is open: it moves, chooses and closes. Anything else (typing, backspace,
 * cursor keys) is left to the prompt, whose text is the filter. Returns false for those.
 */
export function panelKey(state: State, key: Key, run: (action: Action, effects: Effect[]) => void, effects: Effect[]): boolean {
  const panel = state.panel!;
  if (panel.kind === "subagents") return overviewKey(state, key, effects);
  const actions = state.settings.bindings.get(chord(key)) ?? [];
  const has = (...names: Action[]) => names.some((a) => actions.includes(a));
  const { rows, visible } = panelWindow(state);
  if (has("up", "scrollUp")) panel.selected = step(rows, panel.selected, -1);
  else if (has("down", "scrollDown")) panel.selected = step(rows, panel.selected, 1);
  else if (has("pageUp")) panel.selected = step(rows, panel.selected, -visible);
  else if (has("pageDown")) panel.selected = step(rows, panel.selected, visible);
  else if (panel.effort !== undefined && has("left", "right")) {
    const levels = effortsOf(rows[panel.selected]);
    if (levels.length) panel.effort = levels[(Math.max(0, levels.indexOf(panel.effort)) + (has("left") ? levels.length - 1 : 1)) % levels.length]!;
  } else if (has("cancel")) {
    if (panel.kind === "slash") state.slashDismissed = state.editor.text;
    if (panel.kind === "files") dismissMention(state);
    closePanel(state);
  } else if (has("send", "complete")) {
    if ((panel.kind === "slash" || panel.kind === "files") && !rows.length) {
      state.panel = undefined;
      return false;
    }
    choose(state, panel.selected, run, effects);
  } else return false;
  return true;
}

/** The row `by` rows from `from`, kept in the list and moved on past a heading. */
function step(rows: PanelRow[], from: number, by: number): number {
  const dir = by < 0 ? -1 : 1;
  let at = Math.max(0, Math.min(rows.length - 1, from + by));
  while (rows[at]?.heading) at += dir;
  if (at >= 0 && at < rows.length) return at;
  for (at = from; rows[at]?.heading; at -= dir);
  return Math.max(0, at);
}

/** Runs or applies the row at `index` of the filtered list, and closes the picker. A heading does nothing. */
export function choose(state: State, index: number, run: (action: Action, effects: Effect[]) => void, effects: Effect[]) {
  const panel = state.panel!;
  const row = shownRows(state)[index];
  if (!row) return closePanel(state);
  if (row.heading) return;
  if (row.unavailable) return notice(state, `${row.label} is not available`, "warn", 8000, row.unavailable);
  closePanel(state);
  if (panel.kind === "files") return insertMention(state, row, effects);
  if (panel.kind === "changes") return showChange(state, row.id);
  if (panel.kind === "slash") {
    if (row.action) {
      state.editor = ed.emptyEditor();
      return run(row.action, effects);
    }
    state.editor = { text: `${row.label} `, cursor: row.label.length + 1 };
    return;
  }
  if (panel.kind === "subagents") return;
  if (panel.kind === "worker") return pickWorker(state, row.id);
  if (panel.kind === "invite") return makeInvite(state, row.id === "all" ? "all" : "own", effects);
  const change: Change = {};
  const said: string[] = [];
  if (!row.current) {
    change[panel.kind] = row.id;
    said.push(`${panel.kind}: ${row.label}`);
  }
  const levels = effortsOf(row);
  if (panel.kind === "model" && levels.length) {
    const effort = levels.includes(panel.effort ?? "") ? panel.effort! : DEFAULT_EFFORT;
    if (effort !== (pickerAgent(state)?.effort ?? DEFAULT_EFFORT)) {
      change.effort = effort === DEFAULT_EFFORT ? null : effort;
      said.push(`effort: ${effort}`);
    }
  }
  if (said.length && panel.defaults) effects.push(...configWrites(defaultEdits(change)));
  else if (said.length) effects.push({ kind: "configure", change, label: said.join(", ") });
  else notice(state, `${row.label} is already in use`);
}

/** A change to the `[agent]` table: an effort of `null` takes the key out, back to the backend's own. */
function defaultEdits(change: Change): ConfigEdit[] {
  return Object.entries(change).map(([key, value]) => (value === null ? { table: "agent", key, unset: true as const } : { table: "agent", key, value: value as string }));
}

/** The effort levels a model row offers, `default` first. Empty when it has none. */
export function effortsOf(row: PanelRow | undefined): string[] {
  return row?.efforts?.length ? [DEFAULT_EFFORT, ...row.efforts] : [];
}

/** Opens the command list while the prompt is a bare `/word`, and closes it when it is not. */
export function syncSlash(state: State, effects: Effect[]) {
  const text = state.editor.text;
  if (!text.startsWith("/")) state.slashDismissed = undefined;
  if (state.panel && state.panel.kind !== "slash") return;
  const command = /^\/\S*$/.test(text) && text !== state.slashDismissed;
  if (command && !state.panel) openPanel(state, "slash", effects);
  else if (!command && state.panel) state.panel = undefined;
}

/** A click or the wheel over the picker; a click elsewhere closes it. */
export function panelMouse(state: State, m: Extract<Input, { type: "mouse" }>, area: { x: number; y: number; width: number; height: number }, run: (action: Action, effects: Effect[]) => void): Effect[] {
  const effects: Effect[] = [];
  const panel = state.panel!;
  const inside = m.x >= area.x && m.x < area.x + area.width && m.y >= area.y && m.y < area.y + area.height;
  if (m.button === "wheelUp" || m.button === "wheelDown") {
    if (inside) panel.selected = step(shownRows(state), panel.selected, m.button === "wheelUp" ? -1 : 1);
    return effects;
  }
  if (m.release || m.button !== "left") return effects;
  if (!inside) {
    closePanel(state);
    return effects;
  }
  const row = m.y - area.y - 2;
  if (panel.kind === "subagents") {
    const sub = overviewRows(openView(state))[panel.top + row]?.sub;
    if (row >= 0 && sub && row < overviewLayout(state).list) showSubagent(state, sub);
    return effects;
  }
  if (row >= 0) choose(state, panelWindow(state).top + row, run, effects);
  return effects;
}
