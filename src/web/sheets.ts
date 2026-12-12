// What a chip's sheet lists, without the DOM: shared by the page and its tests.
import { profileLabel } from "../client/accounts.ts";
import { subagentList } from "../client/subagents.ts";
import { inner, type AgentView, type Item } from "../client/transcript.ts";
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

/** The session's subagents, listed as the terminal's overview lists them. */
export const subagentsOf = (state: WebState) => subagentList((state.open && state.views.get(state.open)?.transcript.turns) || []);

/** The subagents sheet: asking first, then running, then ended, nested ones indented. */
export function subagentSheet(state: WebState, now = Date.now()): Sheet {
  return {
    title: "Subagents",
    kind: "subagents",
    options: subagentsOf(state).map(({ sub, depth, question }) => {
      const e = sub.ended;
      const said = question ? "waiting for you" : !e ? "working" : e.outcome === "completed" ? "done" : `${e.outcome}${e.message ? `: ${e.message}` : ""}`;
      const time = e?.usage ? `${Math.round(e.usage.tokens / 1000)}k tokens   ${Math.round(e.usage.durationMs / 1000)}s` : !e && sub.started ? `${Math.max(0, Math.round((now - sub.started) / 1000))}s` : "";
      return { id: sub.id, label: `${"\u00a0\u00a0".repeat(depth)}${sub.description || "a subagent"}`, detail: [sub.type, said, time].filter(Boolean).join("   "), current: !!question };
    }),
  };
}

/** The ids of the subagents around `id`, outermost first, then `id` itself. */
export function subagentPath(state: WebState, id: string): string[] {
  const find = (items: Item[], path: string[]): string[] | undefined => {
    for (const i of items) {
      const here = i.kind === "subagent" ? [...path, i.id] : path;
      if (i.kind === "subagent" && i.id === id) return here;
      const found = find(inner(i), here);
      if (found) return found;
    }
    return undefined;
  };
  return find(((state.open && state.views.get(state.open)?.transcript.turns) || []).flatMap((t) => t.items), []) ?? [id];
}
