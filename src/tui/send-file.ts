// `/send PATH [COMPUTER]`: a person sends a file or folder from this computer, no agent in it
// (kb/send-command.md). The receiver accepts it as any file. Progress comes as `file_progress`.
import { statSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import type { Connection } from "../client/connection.ts";
import { openPanel } from "./panel.ts";
import { isOwn, ownWorker } from "./reach.ts";
import { type Effect, notice, openView, type State } from "./state.ts";
import type { PanelRow } from "./types.ts";

/** The computers a file typed here may go to: the core's machine and each lending one, this one left out. */
export function sendTargets(state: State): string[] {
  const here = state.local ? state.machine : ownWorker(state)?.name;
  const all = [state.machine, ...(isOwn(state) ? [] : (state.workers ?? []).map((w) => w.name))];
  return [...new Set(all.filter((n): n is string => !!n && n !== here))];
}

/** Runs `/send`: a known computer as the last word, else a picker when there are several. */
export function sendCommand(state: State, arg: string, effects: Effect[]) {
  if (!arg) return notice(state, "/send PATH [COMPUTER]", "textDim", 6000, "a file or folder of this computer");
  if (!state.local && !ownWorker(state)) {
    return notice(state, "this computer lends no folder now, so nothing here can be sent", "warn", 6000);
  }
  const targets = sendTargets(state);
  const last = arg.match(/^(.*\S)\s+(\S+)$/);
  const named = last && targets.includes(last[2]!) ? last[2]! : undefined;
  const typed = named ? last![1]! : arg;
  const from = state.local ? state.cwd : (state.lending?.root ?? process.cwd());
  const path = resolve(from, typed.replace(/^~(?=$|[\\/])/, homedir()));
  try {
    statSync(path);
  } catch {
    return notice(state, `no file or folder ${path}`, "warn", 6000);
  }
  if (named) return void effects.push({ kind: "sendFile", path, to: named });
  if (!targets.length) return notice(state, "no other computer to send to", "warn", 6000);
  if (targets.length === 1) return void effects.push({ kind: "sendFile", path, to: targets[0]! });
  // The computer picked in the sidebar, or the open session's, is who it is for.
  const shown = state.open === undefined ? state.newWorker : openView(state)?.transcript.worker?.name;
  if (shown && targets.includes(shown)) return void effects.push({ kind: "sendFile", path, to: shown });
  openPanel(state, "send", effects);
  state.panel!.rows = targets.map((name): PanelRow => ({ id: name, label: name }));
  state.panel!.send = path;
}

/** Asks the core to send it. A refusal is a notice, the rest comes as progress. */
export async function sendFileRequest(state: State, c: Connection, effect: { path: string; to: string }) {
  try {
    const sent = await c.request({ type: "send_file", path: effect.path, to: effect.to });
    notice(state, `send ${sent.name} to ${effect.to}`, "textDim", 5000);
  } catch (error) {
    notice(state, (error as Error).message, "warn", 8000);
  }
}
