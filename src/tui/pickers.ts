import { profileLabel } from "./accounts.ts";
import { CoreError } from "../client/connection.ts";
import type { AgentView } from "../client/transcript.ts";
import type { ModelOption, SessionId } from "../protocol.ts";
import type { Backend, Choices } from "./backend.ts";
import { DEFAULT_EFFORT, shownRows, slashRows } from "./panel.ts";
import { isCurrent } from "./cores.ts";
import { modesOf, notice, openAgent, pickerAgent, type Effect, type PanelRow, type State } from "./state.ts";

/**
 * Runs the pickers' effects. `session` gives the open session, creating it first when there is
 * none yet, since the core lists choices per session.
 */
export async function runPicker(state: State, effect: Extract<Effect, { kind: "load" | "configure" | "cycleMode" }>, backend: Backend, session: () => Promise<SessionId>) {
  try {
    const panel = state.panel;
    const id = await session();
    if (effect.kind === "load") {
      const choices = await backend.options(id);
      state.choices.set(id, choices);
      if (isCurrent(state) && state.panel === panel) fill(state, choices);
      return;
    }
    if (effect.kind === "configure") {
      await backend.configure(id, effect.change);
      return notice(state, effect.label);
    }
    const modes = modesOf(state);
    if (!modes.length) return notice(state, "there are no permission modes to pick", "warn");
    const now = modes.findIndex((m) => m.id === (openAgent(state)?.mode ?? "default"));
    const next = modes[(now + 1) % modes.length]!;
    await backend.configure(id, { mode: next.id });
    notice(state, `mode: ${next.name}`);
  } catch (error) {
    const change = effect.kind === "configure" ? effect.change : { mode: "" };
    const what = change.profile !== undefined ? "profile" : change.mode !== undefined ? "mode" : change.model !== undefined ? "model" : "effort";
    if (error instanceof CoreError && error.code === "turn_running") return notice(state, `the ${what} changes after this turn`, "warn");
    if (effect.kind === "load") return notice(state, "could not list the choices", "warn", 6000, (error as Error).message);
    notice(state, `could not change the ${what}`, "warn", 6000, (error as Error).message);
  }
}

/** Puts the listed choices into the open picker, the current one selected. */
function fill(state: State, choices: Choices) {
  const panel = state.panel;
  if (!panel) return;
  const agent = pickerAgent(state);
  if (choices.profiles) state.profiles = choices.profiles;
  if (panel.kind === "slash") panel.rows = slashRows(state);
  else if (panel.kind === "profile") panel.rows = profileRows(state);
  else if (panel.kind === "mode")
    panel.rows = choices.modes.map((m) => ({ id: m.id, label: m.name, description: m.description, current: m.id === (agent?.mode ?? "default") }));
  else {
    panel.rows = modelRows(choices.models, agent);
    panel.effort = agent?.effort ?? DEFAULT_EFFORT;
  }
  if (panel.kind !== "slash") panel.selected = Math.max(0, shownRows(state).findIndex((r) => r.current));
}

/** The core's profiles, the agent's marked, one that cannot be used dimmed with the reason. */
export function profileRows(state: State): PanelRow[] {
  const current = pickerAgent(state)?.profile ?? "default";
  return state.profiles.map((p) => ({
    id: p.id,
    label: profileLabel(state.profiles, p.id),
    ...(p.account?.plan ? { tags: [p.account.plan] } : {}),
    ...(p.available ? (p.dir ? { description: p.dir } : {}) : { description: p.reason ?? "not available", unavailable: p.reason ?? "not available" }),
    current: p.id === current,
  }));
}

/**
 * Every model the backend offers: its main ones, then those offered through a program, then the
 * rest it lists below, each group in its order. Badge and note are tags after the description. The current row has the agent's model as its id.
 * Only when none has, the backend's id (`resolved`, else the model) finds it. A model without a
 * description shows its id.
 */
export function modelRows(models: ModelOption[], agent: Partial<AgentView> | undefined): PanelRow[] {
  const model = agent?.model;
  const backendId = agent?.resolved ?? model;
  const exact = models.findIndex((m) => m.id === model);
  const current = !model ? -1 : exact !== -1 ? exact : models.findIndex((m) => m.id === backendId || m.resolved === backendId);
  const rows = models.map((m, i): PanelRow & { group: number } => {
    const tags = [m.badge, m.note].filter((t): t is string => !!t);
    return {
      id: m.id,
      label: m.name,
      description: m.description || (tags.length ? undefined : m.id),
      current: i === current,
      efforts: m.efforts,
      ...(tags.length ? { tags } : {}),
      ...(m.overflow && !m.program ? { overflow: true } : {}),
      group: m.program ? 1 : m.overflow ? 2 : 0,
    };
  });
  return rows.sort((a, b) => a.group - b.group).map(({ group: _, ...row }) => row);
}
