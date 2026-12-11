import type { Profile } from "../../protocol.ts";
import { profileLabel } from "../accounts.ts";
import type { Scalar } from "../config-write.ts";
import type { Grid, Line, Span } from "../grid.ts";
import { openAgent, type State } from "../state.ts";
import { truncate, width } from "../text.ts";
import { home } from "./parts.ts";
import { limitGroups } from "./status.ts";

/** What enter does on a row. */
export type SettingAct = { kind: "profile"; id: string } | { kind: "edit"; key: string; values: readonly Scalar[] } | { kind: "copy"; text: string } | { kind: "keys" };
export type SettingRow = { line: Line; id?: string; act?: SettingAct; copy?: string };

/** The `[layout]` values the screen changes, each with the values enter steps through. */
export const EDITABLE: Record<string, readonly Scalar[]> = {
  sidebarShown: [true, false],
  sidebar: ["left", "right"],
  statusSpan: ["main", "full"],
  meterUsedFirst: [true, false],
  showEmail: [false, true],
};

const LABEL = 20;
const shown = (v: unknown) => (v === true ? "on" : v === false ? "off" : String(v));

/** The settings screen's rows: accounts first, then the agent's defaults, the interface, keys and the core. */
export function settingsRows(state: State): SettingRow[] {
  const view = state.settingsView;
  const rows: SettingRow[] = [heading("Settings")];
  if (!view?.info) {
    rows.push(view?.error ? { line: [{ text: `could not read the core's settings: ${view.error}`, style: { fg: "error" } }] } : { line: [{ text: "loading", style: { fg: "textMute" } }] });
    return rows;
  }
  const info = view.info;
  const { layout } = state.settings;
  const profiles = info.profiles;
  const label = (id?: string) => profileLabel(profiles, id ?? "default");
  rows.push(blank(), heading("Account"));
  for (const p of profiles) rows.push(...profileRows(state, profiles, p));
  const d = info.defaults;
  rows.push(blank(), heading("Agent defaults"));
  rows.push(value("model", d.model ?? "the backend's default"), value("effort", d.effort ?? "default"), value("mode", d.mode ?? "default"), value("profile", label(d.profile)));
  rows.push(value("switch on limit", shown(d.switchOnLimit)), value("switch order", d.switchOrder.map((id) => label(id)).join(", ") || "none"));
  rows.push(note("read by the core at start: a change takes effect after wisp restart"));
  if (info.config) rows.push(value("config file", home(info.config, state.home), info.config, "agent.config"));
  rows.push(blank(), heading("Interface"));
  for (const [key, values] of Object.entries(EDITABLE))
    rows.push({ ...value(key, shown(layout[key as keyof typeof layout])), id: `layout.${key}`, act: { kind: "edit", key, values } });
  rows.push(value("panelMaxRows", String(layout.panelMaxRows)), value("queueMaxRows", String(layout.queueMaxRows)));
  rows.push(value("account pill", layout.status.includes("account") ? "on" : "off   add \"account\" to [layout] status"));
  if (view.hint) rows.push({ line: [{ text: "could not change the file safely, add this line:  ", style: { fg: "warn" } }, { text: view.hint, style: { fg: "text" } }], copy: view.hint });
  rows.push(blank(), heading("Keys"), { ...value("keys", "/keys lists them, [keys] in the config file changes them"), id: "keys", act: { kind: "keys" } });
  rows.push(blank(), heading("Core"));
  rows.push(value("build", info.core), value("data folder", home(info.data, state.home), info.data, "core.data"), value("socket", home(info.socket, state.home), info.socket, "core.socket"));
  rows.push(value("allow bypass", shown(info.allowBypass)), value("keep API key", shown(info.keepApiKey)));
  return rows;
}

function profileRows(state: State, profiles: Profile[], p: Profile): SettingRow[] {
  const { glyphs, layout } = state.settings;
  const current = p.id === (openAgent(state)?.profile ?? "default");
  const a = p.account;
  const parts: Span[] = [];
  const add = (text: string | undefined, fg: string) => text && parts.push({ text: (parts.length ? "   " : "") + text, style: { fg } });
  let copy: string | undefined;
  if (a) {
    add(a.plan, "text");
    if (layout.showEmail) add(a.email, "textDim");
    if (a.organization && a.organization !== a.email) add(a.organization, "textDim");
  } else {
    copy = p.dir ? `CLAUDE_CONFIG_DIR=${p.dir} claude` : "claude";
    add("not signed in", "warn");
    add(copy, "textDim");
  }
  add(`profile ${p.id}`, "textMute");
  const name = truncate(profileLabel(profiles, p.id), LABEL - 3, glyphs.ellipsis);
  const head: Line = [
    { text: current ? glyphs.current : " ", style: { fg: "success" } },
    { text: " " + name + " ".repeat(Math.max(1, LABEL - 2 - width(name))), style: { fg: p.available ? "text" : "textMute" } },
    ...parts,
  ];
  const rows: SettingRow[] = [{ line: head, id: `profile.${p.id}`, act: { kind: "profile", id: p.id }, ...(copy ? { copy } : {}) }];
  const meters = limitGroups(state, state.profileLimits[p.id] ?? []);
  if (meters.length) rows.push({ line: [{ text: " ".repeat(LABEL) }, ...meters.flatMap((g, i) => (i ? [{ text: "   " }, ...g] : g))] });
  return rows;
}

const heading = (text: string): SettingRow => ({ line: [{ text, style: { fg: "accent2", bold: true } }] });
const blank = (): SettingRow => ({ line: [] });
const note = (text: string): SettingRow => ({ line: [{ text: " ".repeat(LABEL) + text, style: { fg: "textMute" } }] });

function value(name: string, text: string, copy = text, id?: string): SettingRow {
  return {
    line: [{ text: "  " + name.padEnd(LABEL - 2), style: { fg: "textDim" } }, { text, style: { fg: "text" } }],
    copy,
    ...(id ? { id, act: { kind: "copy", text: copy } as SettingAct } : {}),
  };
}

/** The first row shown: the one asked for, moved so the selected row stays in view. */
export function settingsTop(state: State, rows: SettingRow[], height: number): number {
  const view = state.settingsView!;
  return Math.max(0, Math.min(view.top, rows.length - height));
}

export function drawSettings(state: State, grid: Grid, pane: { x: number; y: number; width: number; height: number }) {
  const rows = settingsRows(state);
  const top = settingsTop(state, rows, pane.height);
  rows.slice(top, top + pane.height).forEach((row, y) => {
    const selected = row.id !== undefined && row.id === state.settingsView?.selected;
    if (!selected) return void grid.line(pane.x, pane.y + y, row.line, pane.x + pane.width);
    grid.fill(pane.x, pane.y + y, pane.width, 1, { fg: "onAccent", bg: "accent" });
    grid.line(pane.x, pane.y + y, row.line.map((s) => ({ text: s.text, style: { ...s.style, fg: "onAccent", bg: "accent" } })), pane.x + pane.width);
  });
}
