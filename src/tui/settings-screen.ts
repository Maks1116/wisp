import { profileLabel } from "./accounts.ts";
import { writeSetting } from "./config-write.ts";
import { chord, type Input, type Key } from "./keys.ts";
import { copy, openMenu } from "./menu.ts";
import { load } from "./settings.ts";
import type { CoreInfo } from "../protocol.ts";
import { applySettings, notice, openAgent, type Effect, type State } from "./state.ts";
import { geometry, helpPane } from "./views/frame.ts";
import { settingsRows, settingsTop, type SettingRow } from "./views/settings.ts";

/** Opens the screen and asks the core what it runs with. */
export function openSettings(state: State, effects: Effect[]) {
  state.settingsView = { top: 0 };
  state.help = false;
  state.panel = undefined;
  effects.push({ kind: "coreInfo" });
}

const pane = (state: State) => helpPane(state, geometry(state));
const choices = (rows: SettingRow[]) => rows.flatMap((r, i) => (r.act && r.id ? [{ row: r, i }] : []));

/** The core's answer: shown, and the open agent's profile selected. */
export function infoArrived(state: State, info: CoreInfo) {
  state.profiles = info.profiles;
  const view = state.settingsView;
  if (!view) return;
  view.info = info;
  const id = info.profiles.find((p) => p.id === (openAgent(state)?.profile ?? "default"))?.id ?? info.profiles[0]?.id;
  if (id !== undefined) view.selected ??= `profile.${id}`;
}

/** Keys on the screen. False lets the key through, as quit does. */
export function settingsKey(state: State, key: Key, effects: Effect[]): boolean {
  const view = state.settingsView!;
  const actions = state.settings.bindings.get(chord(key)) ?? [];
  if (actions.includes("quit") || actions.includes("quitIfEmpty")) return false;
  const rows = settingsRows(state);
  const height = pane(state).height;
  const page = Math.max(1, height - 1);
  if (key.name === "escape" || actions.includes("settings")) state.settingsView = undefined;
  else if (actions.includes("up") || actions.includes("down")) move(state, rows, actions.includes("up") ? -1 : 1, height);
  else if (actions.includes("scrollUp") || actions.includes("scrollDown")) scrollBy(state, rows, actions.includes("scrollUp") ? -1 : 1, height);
  else if (actions.includes("pageUp") || actions.includes("pageDown")) scrollBy(state, rows, actions.includes("pageUp") ? -page : page, height);
  else if (key.name === "enter" || key.name === "space") {
    const row = rows.find((r) => r.id !== undefined && r.id === view.selected);
    if (row) choose(state, row, effects);
  }
  return true;
}

function move(state: State, rows: SettingRow[], by: number, height: number) {
  const view = state.settingsView!;
  const list = choices(rows);
  if (!list.length) return;
  const now = list.findIndex((c) => c.row.id === view.selected);
  const next = list[now === -1 ? (by > 0 ? 0 : list.length - 1) : Math.max(0, Math.min(list.length - 1, now + by))]!;
  view.selected = next.row.id;
  const top = settingsTop(state, rows, height);
  if (next.i < top) view.top = next.i === list[0]!.i ? 0 : next.i;
  else if (next.i >= top + height) view.top = next.i - height + 1;
  else view.top = top;
}

function scrollBy(state: State, rows: SettingRow[], by: number, height: number) {
  const view = state.settingsView!;
  view.top = Math.max(0, Math.min(rows.length - height, settingsTop(state, rows, height) + by));
}

/** Enter on a row: switch profile, step a value, copy a path, or show the keys. */
function choose(state: State, row: SettingRow, effects: Effect[]) {
  const act = row.act!;
  if (act.kind === "keys") {
    state.settingsView = undefined;
    state.help = true;
    state.helpTop = 0;
  } else if (act.kind === "copy") copy(state, "copyText", { kind: "setting", text: act.text }, effects);
  else if (act.kind === "edit") {
    const now = state.settings.layout[act.key as keyof State["settings"]["layout"]];
    const at = act.values.indexOf(now as never);
    effects.push({ kind: "writeConfig", table: "layout", key: act.key, value: act.values[(at + 1) % act.values.length]! });
  } else {
    const profiles = state.settingsView!.info!.profiles;
    const profile = profiles.find((p) => p.id === act.id)!;
    const label = profileLabel(profiles, profile.id);
    if (!profile.available) return notice(state, `${label} is not available`, "warn", 8000, profile.reason);
    effects.push({ kind: "configure", change: { profile: profile.id }, label: `profile: ${label}` });
  }
}

/** The wheel scrolls, a click selects a row, a right-click offers to copy its value. */
export function settingsMouse(state: State, m: Extract<Input, { type: "mouse" }>): Effect[] {
  const p = pane(state);
  const rows = settingsRows(state);
  if (m.button === "wheelUp" || m.button === "wheelDown") {
    scrollBy(state, rows, (m.button === "wheelUp" ? -1 : 1) * state.settings.layout.wheelLines, p.height);
    return [];
  }
  if (m.release || m.y < p.y || m.y >= p.y + p.height) return [];
  const row = rows[settingsTop(state, rows, p.height) + m.y - p.y];
  if (m.button === "left" && row?.act && row.id) state.settingsView!.selected = row.id;
  if (m.button === "right" && row?.copy) openMenu(state, { kind: "setting", text: row.copy }, m.x, m.y);
  return [];
}

/** Writes a changed value to the config file and applies it, or keeps the line to add by hand. */
export function writeConfig(state: State, effect: Extract<Effect, { kind: "writeConfig" }>, path: string) {
  const result = writeSetting(path, effect.table, effect.key, effect.value);
  if (state.settingsView) state.settingsView.hint = result.ok ? undefined : result.line;
  if (result.ok) applySettings(state, load(path).settings);
}
