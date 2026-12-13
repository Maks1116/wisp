import type { Item } from "../client/transcript.ts";
import { openView, type PanelRow, type SessionView, type State } from "./state.ts";
import { geometry, transcriptWindow } from "./views/frame.ts";

type Changed = { path: string; added: number; removed: number; call: string };

/** Each changed file with its totals and the last call that changed it, the latest first. */
export function changedFiles(view: SessionView | undefined): Changed[] {
  const files = new Map<string, Changed>();
  const visit = (items: Item[]) => {
    for (const item of items) {
      if (item.kind === "subagent") visit(item.items);
      if (item.kind !== "tool") continue;
      const change = item.result?.change;
      if (change) {
        const was = files.get(change.path);
        files.delete(change.path);
        files.set(change.path, {
          path: change.path,
          added: (was?.added ?? 0) + change.added,
          removed: (was?.removed ?? 0) + change.removed,
          call: item.call,
        });
      }
      visit(item.children);
    }
  };
  for (const turn of view?.transcript.turns ?? []) visit(turn.items);
  return [...files.values()].reverse();
}

/** The open session's lines added and removed, from its listing, else (not listed yet) from its calls. */
export function changeTotals(state: State): { added: number; removed: number } | undefined {
  const info = state.sessions.find((s) => s.id === state.open);
  let sum = { added: 0, removed: 0 };
  if (info) {
    sum = info.changed ?? sum;
  } else {
    for (const f of changedFiles(openView(state)))
      sum = { added: sum.added + f.added, removed: sum.removed + f.removed };
  }
  return sum.added || sum.removed ? sum : undefined;
}

export function changesRows(state: State): PanelRow[] {
  const { plus, minus } = state.settings.glyphs;
  return changedFiles(openView(state)).map((f) => ({
    id: f.path,
    label: f.path,
    detail: `${plus}${f.added} ${minus}${f.removed}`,
  }));
}

export function showChange(state: State, path: string) {
  const view = openView(state);
  const file = changedFiles(view).find((f) => f.path === path);
  if (!view || !file) return;
  view.expanded.add(file.call);
  const { rows } = transcriptWindow(state, geometry(state));
  const at = rows.findIndex((r) => r.target === file.call);
  if (at !== -1) view.scroll = { follow: false, top: at, seen: rows.length };
}
