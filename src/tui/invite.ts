import { nameOf } from "./cores.ts";
import { openDevices } from "./devices.ts";
import { notice, type Effect, type State } from "./state.ts";
import type { SettingRow } from "./views/settings.ts";
import { left } from "./views/devices.ts";

/**
 * `/invite`: at the core's machine, a worker ticket on the devices screen, copied as one line when
 * it comes. Elsewhere a notice: the worker flag is granted only there.
 */
export function invite(state: State, effects: Effect[]) {
  if (!state.local) return notice(state, `a worker invite is made at ${nameOf(state, state.at)}'s machine, with /invite there`, "warn", 6000);
  openDevices(state, effects);
  effects.push({ kind: "device", request: { type: "create_ticket", worker: true } });
}

/** The invite: the one command the other person runs, and that it works once within five minutes. */
export function inviteRows(state: State, ticket: string, expiresAt: number): SettingRow[] {
  const gone = expiresAt <= state.now;
  const command = `wisp join ${ticket}`;
  const room = Math.max(20, state.size.width - 6);
  const rows: SettingRow[] = [
    { line: [{ text: "Worker invite", style: { fg: "accent2", bold: true } }, { text: gone ? "   expired: make a new one" : `   expires in ${left(expiresAt, state.now)}`, style: { fg: gone ? "warn" : "textDim" } }] },
    { line: [{ text: "  The ticket is on the clipboard. Send it to the person lending a folder.", style: { fg: "textDim" } }] },
    { line: [{ text: "  In that folder they run:", style: { fg: "textDim" } }] },
  ];
  for (let at = 0; at < command.length; at += room) rows.push({ copy: command, line: [{ text: `  ${command.slice(at, at + room)}`, style: { fg: "text" } }] });
  rows.push({ line: [{ text: "  It works once, within five minutes. Their machine then shows up here as a worker.", style: { fg: "textMute" } }] });
  return rows;
}
