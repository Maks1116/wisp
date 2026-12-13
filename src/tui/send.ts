import { needsLend } from "./reach.ts";
import { offerLend } from "./join-effects.ts";
import type { Action } from "./defaults.ts";
import * as ed from "./editor.ts";
import { attachedOf, takeAttached } from "./attach.ts";
import { WISP_COMMANDS } from "./panel.ts";
import { notice, type Effect, type SessionView, type State } from "./state.ts";
import { actOnJoined, sessionWorker, workerCommand, workerProblem } from "./workers.ts";

/**
 * The send key: one of wisp's own commands runs, `/worker NAME FOLDER` picks where the next session
 * runs, and anything else, pictures alone included, goes as a prompt. A new session on a worker
 * that is away, or outside its folder, is refused here with the reason and the text kept.
 */
export function sendPrompt(state: State, view: SessionView | undefined, run: (action: Action, effects: Effect[]) => void, effects: Effect[]): boolean {
  const text = state.editor.text;
  if (!text.trim() && !attachedOf(state).length) return actOnJoined(state), true;
  const own = WISP_COMMANDS.find((c) => c.name === text.trim());
  if (own) {
    state.editor = ed.emptyEditor();
    run(own.action, effects);
    return true;
  }
  if (workerCommand(state, text)) return (state.editor = ed.emptyEditor()), true;
  if (state.connection.state === "lost") return notice(state, "not connected to the core", "warn", 4000, "your text is kept"), true;
  if (state.open === undefined && needsLend(state)) return offerLend(state), true;
  const problem = state.open === undefined ? workerProblem(state) : undefined;
  if (problem) return notice(state, problem, "warn", 8000, "your text is kept"), true;
  const where = state.open === undefined ? undefined : sessionWorker(state, view);
  if (where?.away) notice(state, `${view?.transcript.worker?.name} is away: its tool calls fail until it is back`, "warn", 8000);
  effects.push({ kind: "prompt", session: state.open, cwd: state.newCwd, text, ...(state.open === undefined && state.newWorker ? { worker: state.newWorker } : {}), ...takeAttached(state) });
  state.editor = ed.emptyEditor();
  if (view) {
    view.history = undefined;
    view.scroll.follow = true;
  }
  return true;
}
