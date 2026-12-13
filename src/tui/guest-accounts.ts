// The owner's accounts for guests on the devices screen: a guest's own list, or the one for every guest.

import { profileLabel } from "../client/accounts.ts";
import type { Connection } from "../client/connection.ts";
import type { Device, Profile } from "../protocol.ts";
import type { Line } from "./grid.ts";
import type { Key } from "./keys.ts";
import { type Effect, notice, type State } from "./state.ts";
import type { AccountsView } from "./types.ts";
import type { SettingRow } from "./views/settings.ts";

/** A list as the devices screen shows it: `acc 2 > acc 1`, a profile that is gone or signed out marked. */
export function accountsLine(state: State, list: string[] | undefined): Line {
  if (!list?.length) return [{ text: "not set", style: { fg: "textMute" } }];
  const line: Line = [];
  list.forEach((id, i) => {
    if (i) line.push({ text: " > ", style: { fg: "textMute" } });
    const p = state.profiles.find((x) => x.id === id);
    line.push({ text: profileLabel(state.profiles, id), style: { fg: p?.available ? "textDim" : "warn" } });
    if (!p?.available) line.push({ text: p ? " (signed out)" : " (gone)", style: { fg: "warn" } });
  });
  return line;
}

/** Opens the picker for `device`'s list, or for every guest's without one. */
export function startAccounts(state: State, device?: Device) {
  const kept = device ? state.guestAccounts?.devices[device.id] : state.guestAccounts?.general;
  const order = [...(kept ?? []), ...state.profiles.map((p) => p.id).filter((id) => !kept?.includes(id))];
  const rows = order.map((id) => ({ id, on: !!kept?.includes(id) }));
  state.devicesView!.accounts = { ...(device ? { device: device.id, name: device.name } : {}), rows, selected: 0 };
}

/** Space uses a profile or not, the reorder keys move it, enter saves, escape goes back. */
export function accountsKey(state: State, key: Key, actions: string[], effects: Effect[]): boolean {
  const view = state.devicesView!;
  const pick = view.accounts!;
  const at = pick.selected;
  if (key.name === "escape" || actions.includes("devices")) {
    view.accounts = undefined;
  } else if (actions.includes("moveUp") || actions.includes("moveDown")) {
    const to = at + (actions.includes("moveUp") ? -1 : 1);
    if (to < 0 || to >= pick.rows.length) return true;
    [pick.rows[at], pick.rows[to]] = [pick.rows[to]!, pick.rows[at]!];
    pick.selected = to;
  } else if (actions.includes("up")) {
    pick.selected = Math.max(0, at - 1);
  } else if (actions.includes("down")) {
    pick.selected = Math.min(pick.rows.length - 1, at + 1);
  } else if (key.name === "space" || key.text === " ") {
    const row = pick.rows[at];
    if (row) row.on = !row.on;
  } else if (key.name === "enter") {
    view.accounts = undefined;
    const profiles = pick.rows.filter((r) => r.on).map((r) => r.id);
    effects.push({ kind: "guestAccounts", ...(pick.device ? { device: pick.device } : {}), profiles });
  }
  return true;
}

export function accountsRows(state: State, pick: AccountsView): SettingRow[] {
  const { glyphs, keys } = state.settings;
  const title = pick.name ? `Accounts for ${pick.name}` : "Accounts for guests";
  const rows: SettingRow[] = [
    { line: [{ text: title, style: { fg: "accent2", bold: true } }] },
    { line: [{ text: "  in order: the next takes over at a limit", style: { fg: "textMute" } }] },
    { line: [] },
  ];
  const move = `${keys.moveUp[0] ?? ""}/${keys.moveDown[0] ?? ""} - move`;
  let n = 0;
  pick.rows.forEach((row, i) => {
    const p: Profile | undefined = state.profiles.find((x) => x.id === row.id);
    const place = row.on ? `${++n}.` : "  ";
    rows.push({
      id: `account.${i}`,
      act: { kind: "keys" },
      hint: `space - ${row.on ? "drop" : "use"}   ${move}   enter - save   escape - back`,
      line: [
        { text: `  ${row.on ? glyphs.current : " "} ${place} `, style: { fg: "accent" } },
        { text: profileLabel(state.profiles, row.id), style: { fg: row.on ? "text" : "textMute" } },
        ...(p?.available ? [] : [{ text: "   signed out", style: { fg: "warn" } }]),
      ],
    });
  });
  return rows;
}

/** Saves a list, then reads them all again for the screen. */
export async function accountsRequest(state: State, c: Connection, effect: Extract<Effect, { kind: "guestAccounts" }>) {
  try {
    await c.request({
      type: "set_guest_accounts",
      ...(effect.device ? { device: effect.device } : {}),
      profiles: effect.profiles,
    });
    state.guestAccounts = await c.request({ type: "list_guest_accounts" });
    notice(state, effect.profiles.length ? "accounts saved" : "accounts cleared", "textDim", 3000);
  } catch (error) {
    notice(state, (error as Error).message, "warn", 8000);
  }
}
