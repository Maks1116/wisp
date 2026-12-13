import { nameOf } from "./cores.ts";
import { openDevices } from "./devices.ts";
import { closePanel, openPanel } from "./panel.ts";
import { notice, type Effect, type PanelRow, type State } from "./state.ts";
import type { SettingRow } from "./views/settings.ts";
import { left } from "./views/devices.ts";

/** Who an invite is for: someone else's machine, which reaches only its own sessions, or the owner's own. */
export const INVITE_ROWS: PanelRow[] = [
  { id: "own", label: "Someone else", description: "they work on their own machine only" },
  { id: "all", label: "My own computer", description: "it can use everything here" },
];

/**
 * `/invite`: at the core's machine, asks who it is for, then a worker ticket on the devices screen,
 * copied as one line when it comes. Elsewhere a notice: the worker flag is granted only there.
 */
export function invite(state: State, effects: Effect[]) {
  if (!state.local) return notice(state, `a worker invite is made at ${nameOf(state, state.at)}'s machine, with /invite there`, "warn", 6000);
  openPanel(state, "invite", effects);
}

export function makeInvite(state: State, reach: "all" | "own", effects: Effect[]) {
  closePanel(state);
  openDevices(state, effects);
  effects.push({ kind: "device", request: { type: "create_ticket", worker: true, ...(reach === "all" ? { reach } : {}) } });
}

/** The invite: the one command the other person runs, and that it works once within five minutes. */
export function inviteRows(state: State, ticket: string, expiresAt: number, reach: "all" | "own" = "own"): SettingRow[] {
  const gone = expiresAt <= state.now;
  const command = `wisp join ${ticket}`;
  const room = Math.max(20, state.size.width - 6);
  const rows: SettingRow[] = [
    { line: [{ text: reach === "own" ? "Invite for someone else" : "Invite for your own computer", style: { fg: "accent2", bold: true } }, { text: gone ? "   expired: make a new one" : `   expires in ${left(expiresAt, state.now)}`, style: { fg: gone ? "warn" : "textDim" } }] },
    { line: [{ text: "  The ticket is on the clipboard. Send it to the person lending a folder.", style: { fg: "textDim" } }] },
    { line: [{ text: "  In that folder they run:", style: { fg: "textDim" } }] },
  ];
  for (let at = 0; at < command.length; at += room) rows.push({ copy: command, line: [{ text: `  ${command.slice(at, at + room)}`, style: { fg: "text" } }] });
  const what = reach === "own" ? "Their machine may use only the sessions that work in the folder it lends." : "That computer may use everything here, as this one does.";
  rows.push({ line: [{ text: `  ${what}`, style: { fg: "textDim" } }] });
  rows.push({ line: [{ text: "  It works once, within five minutes. Their machine then shows up here as a worker.", style: { fg: "textMute" } }] });
  return rows;
}
