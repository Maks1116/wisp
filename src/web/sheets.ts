// What a chip's sheet lists, without the DOM: shared by the page and its tests.
import { profileLabel } from "../client/accounts.ts";
import type { AgentView } from "../client/transcript.ts";
import type { AgentOptions, Sheet, WebState } from "./state.ts";

/** The session's first agent, as its log says, else as its listing says. */
export function agentOf(state: WebState): (Partial<AgentView> & { backend: string }) | undefined {
  const view = state.open ? state.views.get(state.open) : undefined;
  const logged = view && Object.values(view.transcript.agents)[0];
  if (logged) return logged;
  return state.sessions.find((s) => s.id === state.open)?.agents[0];
}

/** The list a chip opens, from what the core offers for this session. Accounts by label only. */
export function sheetFor(kind: Sheet["kind"], options: AgentOptions, state: WebState, model?: string): Sheet {
  const a = agentOf(state);
  if (kind === "model")
    return { title: "Model", kind, options: options.models.filter((m) => !m.program).map((m) => ({ id: m.id, label: m.name, detail: [m.description, m.note].filter(Boolean).join("  "), current: m.id === a?.model })) };
  if (kind === "effort") {
    const m = options.models.find((o) => o.id === model);
    return { title: `Effort for ${m?.name ?? model}`, kind, model, options: (m?.efforts ?? []).map((e) => ({ id: e, label: e, current: e === a?.effort })) };
  }
  if (kind === "mode") return { title: "Mode", kind, options: options.modes.map((m) => ({ id: m.id, label: m.name, detail: m.description, current: m.id === a?.mode })) };
  return {
    title: "Account",
    kind,
    options: options.profiles.map((p) => ({ id: p.id, label: profileLabel(options.profiles, p.id), detail: p.available ? "" : p.reason, disabled: !p.available, current: p.id === a?.profile })),
  };
}
