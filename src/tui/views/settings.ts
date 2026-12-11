import { profileLabel } from "../accounts.ts";
import type { Value } from "../config-write.ts";
import type { Grid, Line } from "../grid.ts";
import type { State } from "../state.ts";
import { width } from "../text.ts";
import { home } from "./parts.ts";
import { accountRows } from "./settings-account.ts";

/** What enter, or the keys a row names, does on it. */
export type SettingAct =
  | { kind: "profile"; id: string }
  | { kind: "add" }
  | { kind: "signIn"; profile: string; dir?: string }
  | { kind: "picker"; panel: "model" | "mode" | "profile" }
  | { kind: "set"; table: string; key: string; values: readonly Value[]; now: Value }
  | { kind: "number"; key: string; now: number }
  | { kind: "order"; id: string }
  | { kind: "segment" }
  | { kind: "keys" }
  | { kind: "copy"; text: string };

/** `about`: a fact, not a setting, drawn dim and selected without the editing highlight. */
export type SettingRow = { line: Line; id?: string; act?: SettingAct; copy?: string; about?: boolean; hint?: string; cursor?: number };

/** The numeric `[layout]` values the screen changes with left and right or by typing. */
export const NUMBERS = ["sidebarWidth", "promptMaxLines", "promptPadding", "panelMaxRows", "queueMaxRows", "wheelLines", "imageMaxRows", "summaryWidth"] as const;

export const LABEL = 20;
const shown = (v: unknown) => (v === true ? "on" : v === false ? "off" : String(v));

/** The settings screen's rows: accounts, the agent's defaults, the interface, keys, then the facts. */
export function settingsRows(state: State): SettingRow[] {
  const view = state.settingsView;
  const rows: SettingRow[] = [heading("Settings")];
  for (const problem of state.configProblems) rows.push({ line: [{ text: `config: ${problem}`, style: { fg: "warn" } }], copy: problem });
  if (!view?.info) {
    rows.push(view?.error ? { line: [{ text: `could not read the core's settings: ${view.error}`, style: { fg: "error" } }] } : { line: [{ text: "loading", style: { fg: "textMute" } }] });
    return rows;
  }
  const info = view.info;
  const { layout } = state.settings;
  const label = (id?: string) => profileLabel(state.profiles, id ?? "default");
  if (unheard(state)) rows.push({ line: [{ text: "the core did not pick the change up: its log says why", style: { fg: "warn" } }] });
  rows.push(blank(), heading("Account"), ...accountRows(state));
  const d = info.defaults;
  rows.push(blank(), heading("Agent defaults"));
  rows.push(row("agent.model", "model", d.model ?? "the backend's default", { kind: "picker", panel: "model" }, "enter picks"));
  rows.push(row("agent.effort", "effort", d.effort ?? "default", { kind: "picker", panel: "model" }, "enter picks, with the model"));
  rows.push(row("agent.mode", "mode", d.mode ?? "default", { kind: "picker", panel: "mode" }, "enter picks"));
  rows.push(row("agent.profile", "profile", label(d.profile), { kind: "picker", panel: "profile" }, "enter picks"));
  rows.push(row("agent.switchOnLimit", "switch on limit", shown(d.switchOnLimit), { kind: "set", table: "agent", key: "switchOnLimit", values: [true, false], now: d.switchOnLimit }));
  const { moveUp, moveDown } = state.settings.keys;
  d.switchOrder.forEach((id, i) =>
    rows.push(row(`order.${id}`, i ? "" : "switch order", `${i + 1}  ${label(id)}`, { kind: "order", id }, `${moveUp[0] ?? ""} and ${moveDown[0] ?? ""} move it`)),
  );
  rows.push(blank(), heading("Interface"));
  const set = (key: string, values: readonly Value[]) => {
    const now = layout[key as keyof typeof layout] as Value;
    rows.push(row(`layout.${key}`, key, shown(now), { kind: "set", table: "layout", key, values, now }));
  };
  set("sidebarShown", [true, false]);
  set("sidebar", ["left", "right"]);
  set("statusSpan", ["main", "full"]);
  set("meterUsedFirst", [true, false]);
  set("showEmail", [false, true]);
  set("promptRule", [true, false]);
  set("accountLabel", ["auto", "always", "never"]);
  rows.push(row("layout.account", "account pill", shown(layout.status.includes("account")), { kind: "segment" }));
  for (const key of NUMBERS) {
    const input = view.input?.id === `layout.${key}` ? view.input : undefined;
    const r = row(`layout.${key}`, key, input ? input.editor.text : String(layout[key]), { kind: "number", key, now: layout[key] }, "left and right change it, or type a number");
    rows.push(input ? { ...r, cursor: LABEL + width(input.editor.text.slice(0, input.editor.cursor)), hint: "enter keeps it, escape drops it" } : r);
  }
  if (view.hint) rows.push({ line: [{ text: "by hand:  ", style: { fg: "warn" } }, { text: view.hint, style: { fg: "text" } }], copy: view.hint });
  rows.push(blank(), heading("Keys"), row("keys", "keys", "/keys lists them, [keys] in the config file changes them", { kind: "keys" }));
  rows.push(blank(), heading("About"));
  rows.push(fact("about.build", "build", info.core));
  if (info.config) rows.push(fact("about.config", "config file", home(info.config, state.home), info.config));
  rows.push(fact("about.data", "data folder", home(info.data, state.home), info.data), fact("about.socket", "socket", home(info.socket, state.home), info.socket));
  rows.push(fact("about.bypass", "allow bypass", `${shown(info.allowBypass)}   set when the core starts: wisp core --allow-bypass`));
  rows.push(fact("about.apiKey", "keep API key", `${shown(info.keepApiKey)}   set when the core starts: wisp core --keep-api-key`));
  return rows;
}

/** How long a write may go unanswered before the screen says the core did not take it. */
export const RELOAD_WAIT_MS = 2000;

/** A write to the core's tables the core has not answered within the wait. */
export function unheard(state: State): boolean {
  const since = state.settingsView?.waiting;
  return since !== undefined && state.now - since > RELOAD_WAIT_MS;
}

const heading = (text: string): SettingRow => ({ line: [{ text, style: { fg: "accent2", bold: true } }] });
const blank = (): SettingRow => ({ line: [] });

function row(id: string, name: string, text: string, act: SettingAct, hint?: string): SettingRow {
  return { id, act, copy: text, ...(hint ? { hint } : {}), line: [{ text: "  " + name.padEnd(LABEL - 2), style: { fg: "textDim" } }, { text, style: { fg: "text" } }] };
}

function fact(id: string, name: string, text: string, copy = text): SettingRow {
  return { id, about: true, act: { kind: "copy", text: copy }, copy, line: [{ text: "  " + name.padEnd(LABEL - 2), style: { fg: "textMute" } }, { text, style: { fg: "textDim" } }] };
}

/** The first row shown, as far as `top` asks within the rows there are. */
export function settingsTop(state: State, rows: SettingRow[], height: number): number {
  return Math.max(0, Math.min(state.settingsView!.top, rows.length - height));
}

/**
 * A selected setting is highlighted with its keys after it. A selected fact only gets a mark, since
 * enter copies it and nothing changes.
 */
export function drawSettings(state: State, grid: Grid, pane: { x: number; y: number; width: number; height: number }) {
  const rows = settingsRows(state);
  const top = settingsTop(state, rows, pane.height);
  rows.slice(top, top + pane.height).forEach((row, i) => {
    const y = pane.y + i;
    const selected = row.id !== undefined && row.id === state.settingsView?.selected;
    if (!selected) return void grid.line(pane.x, y, row.line, pane.x + pane.width);
    if (row.cursor !== undefined) grid.cursor = { x: pane.x + row.cursor, y };
    if (row.about) {
      grid.line(pane.x, y, [...row.line, { text: "   enter copies", style: { fg: "textMute" } }], pane.x + pane.width);
      return void grid.put(pane.x, y, state.settings.glyphs.prompt, { fg: "accent" });
    }
    const hint: Line = row.hint ? [{ text: `   ${row.hint}` }] : [];
    grid.fill(pane.x, y, pane.width, 1, { fg: "onAccent", bg: "accent" });
    grid.line(pane.x, y, [...row.line, ...hint].map((s) => ({ text: s.text, style: { ...s.style, fg: "onAccent", bg: "accent" } })), pane.x + pane.width);
  });
}
