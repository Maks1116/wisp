import { CoreError } from "../client/connection.ts";
import type { AgentView } from "../client/transcript.ts";
import type { ModelOption, SessionId } from "../protocol.ts";
import type { Backend, Choices } from "./backend.ts";
import { DEFAULT_EFFORT, shownRows, slashRows } from "./panel.ts";
import { notice, openAgent, type Effect, type PanelRow, type State } from "./state.ts";

/**
 * Runs the pickers' effects. `session` gives the open session, creating it first when there is
 * none yet, since the core lists choices per session.
 */
export async function runPicker(state: State, effect: Extract<Effect, { kind: "load" | "configure" | "cycleMode" }>, backend: Backend, session: () => Promise<SessionId>) {
  try {
    const id = await session();
    if (effect.kind === "load") {
      const choices = await backend.options(id);
      state.choices.set(id, choices);
      fill(state, choices);
      return;
    }
    if (effect.kind === "configure") {
      await backend.configure(id, effect.change);
      return notice(state, effect.label);
    }
    const choices = state.choices.get(id) ?? (await backend.options(id));
    state.choices.set(id, choices);
    if (!choices.modes.length) return notice(state, "this core offers no permission modes", "warn");
    const now = choices.modes.findIndex((m) => m.id === (openAgent(state)?.mode ?? "default"));
    const next = choices.modes[(now + 1) % choices.modes.length]!;
    await backend.configure(id, { mode: next.id });
    notice(state, `mode: ${next.name}`);
  } catch (error) {
    const what = effect.kind === "configure" && effect.change.mode === undefined ? (effect.change.model !== undefined ? "model" : "effort") : "mode";
    if (error instanceof CoreError && error.code === "turn_running") return notice(state, `the ${what} changes after this turn`, "warn");
    if (effect.kind === "load") return notice(state, "could not list the choices", "warn", 6000, (error as Error).message);
    notice(state, `could not change the ${what}`, "warn", 6000, (error as Error).message);
  }
}

/** Puts the listed choices into the open picker, the current one selected. */
function fill(state: State, choices: Choices) {
  const panel = state.panel;
  if (!panel) return;
  const agent = openAgent(state);
  if (panel.kind === "slash") panel.rows = slashRows(state);
  else if (panel.kind === "mode")
    panel.rows = choices.modes.map((m) => ({ id: m.id, label: m.name, description: m.description, current: m.id === (agent?.mode ?? "default") }));
  else {
    panel.rows = modelRows(choices.models, agent);
    panel.effort = agent?.effort ?? DEFAULT_EFFORT;
  }
  if (panel.kind !== "slash") panel.selected = Math.max(0, shownRows(state).findIndex((r) => r.current));
}

/**
 * Aliases (those standing for another id, or named without a version) are listed. Other ids wait
 * for the filter, unless one is in use. The current row is the one whose id or resolved id is the
 * agent's model, an exact id first. With no model known yet, `default` is.
 */
export function modelRows(models: ModelOption[], agent: AgentView | undefined): PanelRow[] {
  const model = agent?.model ?? "default";
  const current =
    [models.findIndex((m) => m.id === model), models.findIndex((m) => m.resolved === model && m.id !== "default"), models.findIndex((m) => m.resolved === model)].find((i) => i !== -1) ?? -1;
  const alias = (m: ModelOption) => m.resolved !== undefined || !/\d/.test(m.id);
  const some = models.some(alias);
  return models.map((m, i) => ({
    id: m.id,
    label: m.name,
    description: m.description,
    current: i === current,
    efforts: m.efforts,
    hidden: some && !alias(m) && i !== current,
  }));
}
