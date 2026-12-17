import { type ListedSubagent, subagentList } from "../client/subagents.ts";
import type { Subagent } from "../client/transcript.ts";
import type { Action } from "./defaults.ts";
import { chord, type Key } from "./keys.ts";
import { openSide } from "./side.ts";
import { type Effect, notice, openView, type SessionView, type State } from "./state.ts";
import { allSubagents, subagentId, subagentOpen } from "./views/subagent.ts";

export type OverviewRow = ListedSubagent;

/** The session's subagents for the overview, in the order `subagentList` gives. */
export const overviewRows = (view: SessionView | undefined): OverviewRow[] =>
  subagentList(view?.transcript.turns ?? []);

/** The selected row, kept by its subagent so live updates that reorder the list keep it. */
export function overviewSelected(state: State, rows = overviewRows(openView(state))): number {
  const panel = state.panel!;
  const at = rows.findIndex((r) => r.sub.id === panel.pick);
  panel.selected = at === -1 ? Math.max(0, Math.min(panel.selected, rows.length - 1)) : at;
  panel.pick = rows[panel.selected]?.sub.id;
  return panel.selected;
}

export function openOverview(state: State): boolean {
  if (!overviewRows(openView(state)).length) {
    notice(state, "no subagents");
    return false;
  }
  state.barFocus = undefined;
  state.panel = { kind: "subagents", title: "Subagents", rows: [], selected: 0, top: 0, saved: state.editor };
  state.editor = { text: "", cursor: 0 };
  return true;
}

/** Closes the overview and opens the subagent in the side pane. The transcript stays where it was. */
export function showSubagent(state: State, sub: Subagent) {
  close(state);
  openSide(state, sub);
}

function close(state: State) {
  const saved = state.panel?.saved;
  state.panel = undefined;
  if (saved) state.editor = saved;
}

const ANSWERS: Partial<Record<Action, string>> = {
  answerAllow: "allow",
  answerAlways: "allow_always",
  answerReject: "reject",
};

/** Keys while the overview is open. Other typing is held, so nothing reaches the prompt. */
export function overviewKey(state: State, key: Key, effects: Effect[]): boolean {
  const panel = state.panel!;
  const actions = state.settings.bindings.get(chord(key)) ?? [];
  const has = (...names: Action[]) => names.some((a) => actions.includes(a));
  const rows = overviewRows(openView(state));
  const at = overviewSelected(state, rows);
  const move = (to: number) => {
    panel.pick = rows[Math.max(0, Math.min(rows.length - 1, to))]?.sub.id;
  };
  if (has("up", "scrollUp")) {
    if (at === 0) close(state);
    else move(at - 1);
  } else if (has("down", "scrollDown")) {
    move(at + 1);
  } else if (has("pageUp")) {
    move(at - state.settings.layout.overviewRows);
  } else if (has("pageDown")) {
    move(at + state.settings.layout.overviewRows);
  } else if (has("cancel")) {
    close(state);
  } else if (has("send")) {
    if (rows[at]) showSubagent(state, rows[at].sub);
    else close(state);
  } else {
    const kind = actions.map((a) => ANSWERS[a]).find(Boolean);
    const question = rows[at]?.question;
    const choice = kind && question?.choices.find((c) => c.kind === kind);
    if (choice && state.open) {
      effects.push({ kind: "answer", session: state.open, ask: question!.ask, choice: choice.id });
    } else if (!key.text || key.ctrl || key.alt) {
      return false;
    }
  }
  return true;
}

/** Opens every subagent block, or closes them all when every one is open. */
export function toggleSubagents(view: SessionView, byDefault: boolean) {
  const every = view.transcript.turns.flatMap((t) => allSubagents(t.items));
  const ctx = { expanded: view.expanded, subagentsOpen: view.subagentsOpen ?? byDefault };
  view.subagentsOpen = every.some((s) => !subagentOpen(s, ctx));
  for (const s of every) view.expanded.delete(subagentId(s));
}
