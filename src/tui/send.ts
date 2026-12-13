import type { Action } from "./defaults.ts";
import * as ed from "./editor.ts";
import { attachedOf, takeAttached } from "./attach.ts";
import { WISP_COMMANDS } from "./panel.ts";
import { shut } from "./pairings.ts";
import { notice, type Effect, type SessionView, type State } from "./state.ts";
import { sessionWorker, workerProblem } from "./workers.ts";

/**
 * The send key: one of wisp's own commands runs, and anything else, pictures alone included, goes
 * as a prompt. A new session on a computer that is away is refused here with the reason and the
 * text kept.
 */
export function sendPrompt(state: State, view: SessionView | undefined, run: (action: Action, effects: Effect[]) => void, effects: Effect[]): boolean {
  const text = state.editor.text;
  if (!text.trim() && !attachedOf(state).length) return true;
  const own = WISP_COMMANDS.find((c) => c.name === text.trim());
  if (own) {
    state.editor = ed.emptyEditor();
    run(own.action, effects);
    return true;
  }
  if (shut(state)) return notice(state, state.connection.reason ?? "this computer does not let this device in", "warn", 6000, "/devices - forget it"), true;
  if (state.connection.state === "lost") return notice(state, "not connected to the computer that runs Claude", "warn", 4000, "your text is kept"), true;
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
