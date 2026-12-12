import { relayUrlProblem } from "../wire/relay.ts";
import { profileLabel } from "./accounts.ts";
import { writeEdits, type ConfigEdit } from "../config-edit.ts";
import { configWrites } from "./config-owner.ts";
import { openDevices } from "./devices.ts";
import { LISTEN_DEFAULT } from "./views/settings-remote.ts";
import type { Action } from "./defaults.ts";
import type { Key } from "./keys.ts";
import { copy } from "./menu.ts";
import { openPanel } from "./panel.ts";
import { editLine } from "./rename.ts";
import { load } from "./settings.ts";
import { applySettings, notice, type Effect, type State } from "./state.ts";
import type { SettingRow } from "./views/settings.ts";

const NAME = /^[A-Za-z0-9-]+$/;

/** Enter on a row: what it does depends on what the row holds. */
export function choose(state: State, row: SettingRow, effects: Effect[]) {
  const view = state.settingsView!;
  const act = row.act!;
  const write = (...edits: ConfigEdit[]) => effects.push(...configWrites(edits));
  switch (act.kind) {
    case "keys":
      state.settingsView = undefined;
      state.help = true;
      state.helpTop = 0;
      return;
    case "copy":
      return copy(state, "copyText", { kind: "setting", text: act.text }, effects);
    case "set":
      return void write({ table: act.table, key: act.key, value: act.values[(act.values.indexOf(act.now) + 1) % act.values.length]! });
    case "segment": {
      const status = state.settings.layout.status;
      const after = Math.max(status.indexOf("profile"), status.indexOf("model"));
      const next = status.includes("account") ? status.filter((s) => s !== "account") : [...status.slice(0, after + 1), "account", ...status.slice(after + 1)];
      return void write({ table: "layout", key: "status", value: next });
    }
    case "number":
      return startNumber(state, act.key, String(act.now));
    case "order":
      return notice(state, `${state.settings.keys.moveUp[0] ?? ""} and ${state.settings.keys.moveDown[0] ?? ""} move it in the order`);
    case "picker":
      return openPanel(state, act.panel, effects, true);
    case "listen": {
      if (act.on) return void write({ table: "remote", key: "listen", unset: true });
      const text = view.info?.remote?.listen ?? LISTEN_DEFAULT;
      view.input = { id: "remote.listen", kind: "listen", editor: { text, cursor: text.length } };
      view.selected = "remote.listen";
      return;
    }
    case "relay": {
      const text = view.info?.remote?.relay?.url ?? "wss://";
      view.input = { id: "remote.relayUrl", kind: "relay", editor: { text, cursor: text.length } };
      view.selected = "remote.relayUrl";
      return;
    }
    case "devices":
      return openDevices(state, effects);
    case "add":
      view.offer = undefined;
      view.input = { id: "account.add", kind: "name", editor: { text: "", cursor: 0 } };
      return;
    case "signIn":
      view.offer = undefined;
      return void effects.push({ kind: "signIn", profile: act.profile, ...(act.dir ? { dir: act.dir } : {}) });
    case "profile": {
      const profile = state.profiles.find((p) => p.id === act.id);
      if (!profile) return;
      const label = profileLabel(state.profiles, profile.id);
      if (!profile.available) return notice(state, `${label} is not available`, "warn", 8000, profile.reason);
      return void effects.push({ kind: "configure", change: { profile: profile.id }, label: `profile: ${label}` });
    }
  }
}

export function startNumber(state: State, key: string, text: string) {
  state.settingsView!.input = { id: `layout.${key}`, kind: "number", editor: { text, cursor: text.length } };
}

export function stepNumber(state: State, key: string, now: number, by: number, effects: Effect[]) {
  effects.push({ kind: "writeConfig", edits: [{ table: "layout", key, value: Math.max(0, now + by) }] });
}

/** Moves a profile one place in the switch order and writes the whole list. */
export function moveOrder(state: State, id: string, by: number, effects: Effect[]) {
  const order = [...state.settingsView!.info!.defaults.switchOrder];
  const at = order.indexOf(id);
  const to = at + by;
  if (at === -1 || to < 0 || to >= order.length) return;
  [order[at], order[to]] = [order[to]!, order[at]!];
  state.settingsView!.selected = `order.${id}`;
  effects.push({ kind: "setConfig", edits: [{ table: "agent", key: "switchOrder", value: order }] });
}

/** Keys while a value is typed in place: the send key keeps it, the cancel key drops it. */
export function inputKey(state: State, key: Key, actions: Action[], effects: Effect[]) {
  const view = state.settingsView!;
  const input = view.input!;
  if (actions.includes("cancel")) return void (view.input = undefined);
  if (!actions.includes("send")) {
    const next = editLine(input.editor, key, actions);
    if (next) input.editor = next;
    return;
  }
  const text = input.editor.text.trim();
  if (input.kind === "number") {
    view.input = undefined;
    if (!/^\d+$/.test(text)) return notice(state, "a whole number, 0 or more", "warn");
    return void effects.push({ kind: "writeConfig", edits: [{ table: "layout", key: input.id.slice("layout.".length), value: Number(text) }] });
  }
  if (input.kind === "listen") {
    view.input = undefined;
    view.selected = "remote.access";
    if (!/^(\[[0-9a-fA-F:.]+\]|[^:\s[\]]+):\d{1,5}$/.test(text)) return notice(state, "an address is host:port, as 0.0.0.0:7420", "warn");
    return void effects.push({ kind: "setConfig", edits: [{ table: "remote", key: "listen", value: text }] });
  }
  if (input.kind === "relay") {
    view.input = undefined;
    view.selected = "remote.relay";
    if (!text || text === "wss://") return void effects.push({ kind: "setConfig", edits: [{ table: "remote", key: "relay", unset: true }] });
    const problem = relayUrlProblem(text);
    if (problem) return notice(state, problem, "warn");
    return void effects.push({ kind: "setConfig", edits: [{ table: "remote", key: "relay", value: text }] });
  }
  if (input.kind === "label") {
    view.input = undefined;
    const table = `profiles.${input.id.slice("profile.".length)}`;
    return void effects.push({ kind: "setConfig", edits: [text ? { table, key: "label", value: text } : { table, key: "label", unset: true }] });
  }
  if (!NAME.test(text)) return notice(state, "a name takes letters, digits and dashes", "warn");
  if (state.profiles.some((p) => p.id === text)) return notice(state, `there is a profile named ${text}`, "warn");
  view.input = undefined;
  const dir = `~/.claude-${text}`;
  view.offer = { profile: text, dir };
  view.selected = "account.offer";
  effects.push({ kind: "setConfig", edits: [{ table: `profiles.${text}`, key: "dir", value: dir }] });
}

/** Writes the UI's own edits to the config file, all or none, and reads the file again. */
export function runWrite(state: State, effect: Extract<Effect, { kind: "writeConfig" }>, path: string) {
  const result = writeEdits(path, effect.edits);
  const view = state.settingsView;
  if (view) view.hint = result.ok ? undefined : result.byHand.join("   ");
  if (!result.ok) {
    if (view) view.offer = undefined;
    return;
  }
  applySettings(state, load(path).settings);
}

/**
 * The core took an edit to its tables: shown at once, until the pushes that follow its reload
 * replace it with what the core read.
 */
export function configTaken(state: State, edit: ConfigEdit) {
  const info = state.settingsView?.info;
  if (edit.table === "agent" && info && "key" in edit) {
    const defaults = info.defaults as Record<string, unknown>;
    if ("unset" in edit) delete defaults[edit.key];
    else defaults[edit.key] = edit.value;
  }
  if (!edit.table.startsWith("profiles.")) return;
  const id = edit.table.slice("profiles.".length);
  const at = state.profiles.findIndex((p) => p.id === id);
  if ("drop" in edit) {
    state.profiles = state.profiles.filter((p) => p.id !== id);
    if (info) info.defaults.switchOrder = info.defaults.switchOrder.filter((p) => p !== id);
  } else if (at === -1 && "value" in edit && edit.key === "dir") state.profiles = [...state.profiles, { id, dir: String(edit.value), available: false }];
  else if (at !== -1 && edit.key === "label") {
    const { label: _, ...rest } = state.profiles[at]!;
    state.profiles = state.profiles.map((p, i) => (i === at ? ("value" in edit ? { ...rest, label: String(edit.value) } : rest) : p));
  }
  if (info) info.profiles = state.profiles;
}

