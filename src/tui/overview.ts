import { subagentList, type ListedSubagent } from "../client/subagents.ts";
import { inner, type Item, type Subagent } from "../client/transcript.ts";
import type { Action } from "./defaults.ts";
import { chord, type Key } from "./keys.ts";
import { notice, openView, type Effect, type SessionView, type State } from "./state.ts";
import { geometry, transcriptWindow } from "./views/frame.ts";
import { allSubagents, shownSubagents, subagentId, subagentOpen } from "./views/subagent.ts";

export type OverviewRow = ListedSubagent;

/** The session's subagents for the overview, in the order `subagentList` gives. */
export const overviewRows = (view: SessionView | undefined): OverviewRow[] => subagentList(view?.transcript.turns ?? []);

/** The selected row, kept by its subagent so live updates that reorder the list keep it. */
export function overviewSelected(state: State, rows = overviewRows(openView(state))): number {
  const panel = state.panel!;
  const at = rows.findIndex((r) => r.sub.id === panel.pick);
  panel.selected = at === -1 ? Math.max(0, Math.min(panel.selected, rows.length - 1)) : at;
  panel.pick = rows[panel.selected]?.sub.id;
  return panel.selected;
}

/** Opens the overview, or says there is nothing to show. */
export function openOverview(state: State): boolean {
  if (!overviewRows(openView(state)).length) {
    notice(state, "no subagents in this session now");
    return false;
  }
  state.barFocus = undefined;
  state.panel = { kind: "subagents", title: "Subagents", rows: [], selected: 0, top: 0, saved: state.editor };
  state.editor = { text: "", cursor: 0 };
  return true;
}

/** Closes the overview, expands the subagent's block and those around it, and scrolls the transcript to it. */
export function showSubagent(state: State, sub: Subagent) {
  const view = openView(state);
  close(state);
  if (!view) return;
  const ctx = { expanded: view.expanded, subagentsOpen: view.subagentsOpen ?? state.settings.layout.subagentsOpen };
  for (const s of [...ancestors(view.transcript.turns.flatMap((t) => t.items), sub), sub]) if (!subagentOpen(s, ctx)) flip(view, s);
  const { rows } = transcriptWindow(state, geometry(state));
  const at = rows.findIndex((r) => r.target === subagentId(sub));
  if (at !== -1) view.scroll = { follow: false, top: at, seen: rows.length };
}

function ancestors(items: Item[], sub: Subagent): Subagent[] {
  for (const item of items) {
    if (item === sub) return [];
    const below = ancestors(inner(item), sub);
    if (below.length || inner(item).some((i) => i === sub || holds(i, sub))) return item.kind === "subagent" ? [item, ...below] : below;
  }
  return [];
}
const holds = (item: Item, sub: Subagent): boolean => inner(item).some((i) => i === sub || holds(i, sub));

function close(state: State) {
  const saved = state.panel?.saved;
  state.panel = undefined;
  if (saved) state.editor = saved;
}

const ANSWERS: Partial<Record<Action, string>> = { answerAllow: "allow", answerAlways: "allow_always", answerReject: "reject" };

/**
 * Keys while the overview is open: up and down move, up past the first row and the cancel key go
 * back to the prompt, the send key shows the subagent in the transcript, and the answer keys
 * answer the question the selected one waits on. Other typing is held, so nothing reaches the prompt.
 */
export function overviewKey(state: State, key: Key, effects: Effect[]): boolean {
  const panel = state.panel!;
  const actions = state.settings.bindings.get(chord(key)) ?? [];
  const has = (...names: Action[]) => names.some((a) => actions.includes(a));
  const rows = overviewRows(openView(state));
  const at = overviewSelected(state, rows);
  const move = (to: number) => (panel.pick = rows[Math.max(0, Math.min(rows.length - 1, to))]?.sub.id);
  if (has("up", "scrollUp")) at === 0 ? close(state) : move(at - 1);
  else if (has("down", "scrollDown")) move(at + 1);
  else if (has("pageUp")) move(at - state.settings.layout.overviewRows);
  else if (has("pageDown")) move(at + state.settings.layout.overviewRows);
  else if (has("cancel")) close(state);
  else if (has("send")) rows[at] ? showSubagent(state, rows[at].sub) : close(state);
  else {
    const kind = actions.map((a) => ANSWERS[a]).find(Boolean);
    const question = rows[at]?.question;
    const choice = kind && question?.choices.find((c) => c.kind === kind);
    if (choice && state.open) effects.push({ kind: "answer", session: state.open, ask: question!.ask, choice: choice.id });
    else if (!key.text || key.ctrl || key.alt) return false;
  }
  return true;
}

/** The key for one subagent toggles the running one, or the last, among those drawn. The key for all flips every one. */
export function toggleSubagents(view: SessionView, all: boolean, byDefault: boolean) {
  const items = view.transcript.turns.flatMap((t) => t.items);
  const ctx = { expanded: view.expanded, subagentsOpen: view.subagentsOpen ?? byDefault };
  if (all) {
    const every = allSubagents(items);
    view.subagentsOpen = every.some((s) => !subagentOpen(s, ctx));
    for (const s of every) view.expanded.delete(subagentId(s));
    return;
  }
  const shown = shownSubagents(items, ctx);
  const one = shown.findLast((s) => !s.ended) ?? shown.at(-1);
  if (one) flip(view, one);
}

const flip = (view: SessionView, sub: Subagent) => (view.expanded.has(subagentId(sub)) ? view.expanded.delete(subagentId(sub)) : view.expanded.add(subagentId(sub)));
