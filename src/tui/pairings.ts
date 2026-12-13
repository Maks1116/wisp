// The devices screen's first part: the computers this device is paired with, as `wisp cores`
// lists them, each with how it is reached and how it stands now, to forget or switch to.
import { scoped, switchCore } from "./cores.ts";
import { keyOfName } from "./forget.ts";
import { openJoin } from "./join-effects.ts";
import type { Action } from "./defaults.ts";
import type { Key } from "./keys.ts";
import type { Effect, State } from "./state.ts";
import { width } from "./text.ts";
import { LABEL, type SettingRow } from "./views/settings.ts";

/** How a pairing is reached: through a relay, or at an address. */
export function reached(addresses: string[]): string {
  try {
    const url = new URL(addresses[0] ?? "");
    return url.pathname.startsWith("/c/") ? `through ${url.host}` : `at ${url.host}`;
  } catch {
    return "no address";
  }
}

/** How the computer stands with this device now, in words. */
export function standing(state: State, name: string): { text: string; fg: string } {
  const key = keyOfName(state, name);
  if (key === undefined) return { text: "not open in this wisp", fg: "textMute" };
  const c = scoped(state, key).connection;
  if (c.state === "connected") return { text: "connected", fg: "success" };
  if (c.state === "connecting") return { text: "connecting", fg: "textMute" };
  if (c.state === "lost") return { text: "away", fg: "warn" };
  if (c.state === "removed") return { text: "removed you", fg: "error" };
  if (c.state === "waiting") return { text: "waiting for approval", fg: "warn" };
  return { text: "refused", fg: "error" };
}

/** The part's rows, none when this device is paired with nothing. */
export function pairingRows(state: State): SettingRow[] {
  const view = state.devicesView!;
  const list = view.pairings ?? [];
  if (!list.length) return [];
  const { keys, glyphs } = state.settings;
  const rows: SettingRow[] = [{ line: [{ text: "Computers you are connected to", style: { fg: "accent2", bold: true } }] }];
  for (const p of list) {
    const id = `pairing.${p.name}`;
    const head = { text: "  " + p.name + " ".repeat(Math.max(1, LABEL - 2 - width(p.name))), style: { fg: "text" } };
    if (view.forgetting === p.name) {
      rows.push({ id, act: { kind: "keys" }, line: [head, { text: `forget ${p.name}? this folder stops being shared with it   y/n`, style: { fg: "warn" } }] });
      continue;
    }
    const key = keyOfName(state, p.name);
    const how = standing(state, p.name);
    const guest = key !== undefined && scoped(state, key).reach === "own";
    const hints = [`${keys.forgetCore[0] ?? ""} - forget`, ...(key !== undefined && key !== state.at && state.cores.size > 1 ? ["enter - switch to it"] : []), `${keys.introduce[0] ?? ""} - join with an invite`];
    rows.push({
      id,
      act: { kind: "keys" },
      hint: hints.join("   "),
      line: [head, { text: reached(p.addresses), style: { fg: "textDim" } }, { text: `   ${how.text}`, style: { fg: how.fg } }, ...(guest ? [{ text: "   guest", style: { fg: "accent2" } }] : [])],
    });
  }
  rows.push({ id: "join", act: { kind: "keys" }, line: [{ text: `  ${glyphs.plus} join another computer with an invite`, style: { fg: "text" } }], hint: "enter - paste an invite someone sent you" });
  return rows;
}

/** A key on a pairing row, or the y that confirms forgetting. Undefined lets the screen handle it. */
export function pairingKey(state: State, key: Key, actions: Action[], effects: Effect[]): true | undefined {
  const view = state.devicesView!;
  if (view.forgetting) {
    const name = view.forgetting;
    view.forgetting = undefined;
    if ((key.text ?? key.name) === "y") effects.push({ kind: "forgetCore", name });
    return true;
  }
  const name = view.selected?.startsWith("pairing.") ? view.selected.slice("pairing.".length) : undefined;
  if (name === undefined) return undefined;
  if (actions.includes("forgetCore")) return (view.forgetting = name), true;
  if (actions.includes("introduce")) return openJoin(state), true;
  const at = keyOfName(state, name);
  if (key.name === "enter" && at !== undefined && at !== state.at) return switchCore(state, at), true;
  return key.name === "enter" ? true : undefined;
}

/** Whether the computer of the open session does not let this device in. */
export const shut = (state: State) => state.connection.state === "removed" || state.connection.state === "refused";

/** The only computer removed this device: f on an empty prompt forgets it, for the first-run screen. */
export const forgetHere = (state: State, actions: Action[]) =>
  actions.includes("forgetCore") && state.cores.size === 1 && !!state.core && shut(state) && !state.editor.text && !state.panel && !state.devicesView && !state.settingsView;
