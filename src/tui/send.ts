import { addDirCommand } from "./add-dir.ts";
import { attachedOf, takeAttached } from "./attach.ts";
import type { Action } from "./defaults.ts";
import * as ed from "./editor.ts";
import { effortCommand } from "./effort.ts";
import { folderCommand } from "./folders.ts";
import { shut } from "./pairings.ts";
import { sendCommand } from "./send-file.ts";
import { WISP_COMMANDS } from "./slash.ts";
import { type Effect, notice, type SessionView, type State } from "./state.ts";
import { sessionWorker, workerProblem } from "./workers.ts";

/** The send key: one of wisp's own commands runs, and anything else, pictures alone included, goes as a prompt. */
export function sendPrompt(
  state: State,
  view: SessionView | undefined,
  run: (action: Action, effects: Effect[]) => void,
  effects: Effect[],
): boolean {
  const text = state.editor.text;
  if (!text.trim() && !attachedOf(state).length) return true;
  const folder = text.trim().match(/^\/folder(?:\s+([\s\S]*))?$/);
  if (folder) {
    state.editor = ed.emptyEditor();
    folderCommand(state, folder[1]?.trim() ?? "");
    return true;
  }
  const sent = text.trim().match(/^\/send(?:\s+([\s\S]*))?$/);
  if (sent) {
    state.editor = ed.emptyEditor();
    sendCommand(state, sent[1]?.trim() ?? "", effects);
    return true;
  }
  const dir = text.trim().match(/^\/(add|remove)-dir(?:\s+([\s\S]*))?$/);
  if (dir) {
    state.editor = ed.emptyEditor();
    addDirCommand(state, dir[2]?.trim() ?? "", effects, dir[1] === "remove");
    return true;
  }
  const effort = text.trim().match(/^\/effort\s+(\S+)$/);
  if (effort) {
    state.editor = ed.emptyEditor();
    effortCommand(state, effort[1]!, effects);
    return true;
  }
  const own = WISP_COMMANDS.find((c) => c.name === text.trim());
  if (own) {
    state.editor = ed.emptyEditor();
    run(own.action, effects);
    return true;
  }
  if (shut(state)) {
    const said = `${state.core ?? "this computer"} ${state.connection.state} this device`;
    notice(state, said, "warn", 6000, `${state.settings.keys.forgetCore[0] ?? ""} - forget`);
    return true;
  }
  if (state.connection.state === "lost") {
    notice(state, "not connected", "warn", 4000, "your text is kept");
    return true;
  }
  const problem = state.open === undefined ? workerProblem(state) : undefined;
  if (problem) {
    notice(state, problem, "warn", 8000, "your text is kept");
    return true;
  }
  const where = state.open === undefined ? undefined : sessionWorker(state, view);
  if (where?.away) notice(state, `${view?.transcript.worker?.name} is away, its tool calls fail`, "warn", 8000);
  effects.push({
    kind: "prompt",
    session: state.open,
    cwd: state.newCwd,
    text,
    ...(state.open === undefined && state.newWorker ? { worker: state.newWorker } : {}),
    ...takeAttached(state),
  });
  state.editor = ed.emptyEditor();
  if (view) {
    view.history = undefined;
    view.scroll.follow = true;
  }
  return true;
}
