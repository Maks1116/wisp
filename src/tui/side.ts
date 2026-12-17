import type { Subagent } from "../client/transcript.ts";
import type { Action } from "./defaults.ts";
import { chord, type Key } from "./keys.ts";
import { notice, openView, type Scroll, type SessionView, type State } from "./state.ts";
import { geometry, sideWindow, transcriptWindow } from "./views/frame.ts";
import { sideOf } from "./views/side.ts";
import { allSubagents } from "./views/subagent.ts";
import type { Row } from "./views/transcript.ts";

/** Opens a subagent in the side pane, or replaces the one there. The transcript stays where it was. */
export function openSide(state: State, sub: Subagent) {
  const view = openView(state);
  if (!view) return;
  if (view.side) {
    view.side = { ...view.side, sub: sub.id, scroll: { follow: true, top: 0, seen: 0 } };
    return;
  }
  const was = { ...view.scroll };
  keepPlace(state, view, () => {
    view.side = { sub: sub.id, scroll: { follow: true, top: 0, seen: 0 }, focus: true };
  });
  view.side!.kept = { was, set: { ...view.scroll } };
}

export function closeSide(state: State) {
  const view = openView(state);
  const kept = view?.side?.kept;
  if (!view?.side) return;
  const untouched = kept && kept.set.follow === view.scroll.follow && kept.set.top === view.scroll.top;
  if (kept && untouched) {
    view.side = undefined;
    view.scroll = { ...kept.was, seen: Math.min(kept.was.seen, view.scroll.seen) };
    return;
  }
  keepPlace(state, view, () => {
    view.side = undefined;
  });
}

/** The same subagent closes the pane, another replaces it. */
export function toggleSide(state: State, id: string) {
  const view = openView(state);
  const sub = view?.transcript.turns.flatMap((t) => allSubagents(t.items)).find((s) => s.id === id);
  if (!sub) return;
  if (view?.side?.sub === id) closeSide(state);
  else openSide(state, sub);
}

/** The running subagent, else the last one. */
export function pickSubagent(view: SessionView | undefined): Subagent | undefined {
  const all = view?.transcript.turns.flatMap((t) => allSubagents(t.items)) ?? [];
  return all.findLast((s) => !s.ended) ?? all.at(-1);
}

/** Steps to the next or previous subagent in transcript order, opening the pane if it is closed. */
export function stepSide(state: State, by: 1 | -1) {
  const view = openView(state);
  const side = sideOf(view);
  if (!side) {
    const all = view?.transcript.turns.flatMap((t) => allSubagents(t.items)) ?? [];
    const first = by > 0 ? all[0] : all.at(-1);
    if (first) openSide(state, first);
    else notice(state, "no subagents");
    return;
  }
  const at = side.all.indexOf(side.sub);
  const next = side.all[(at + by + side.all.length) % side.all.length];
  if (next) openSide(state, next);
}

export function sideScroll(state: State, by: number) {
  const view = openView(state);
  const win = sideWindow(state, geometry(state));
  if (!view?.side || !win) return;
  const bottom = Math.max(0, win.rows.length - win.body.height);
  const top = Math.max(0, Math.min(bottom, win.top + by));
  view.side.scroll = { follow: top >= bottom, top, seen: win.rows.length };
}

/**
 * Keys for the side pane: escape closes it, and while it has focus, or covers the transcript,
 * scrolling and up and down move it, and left and right step through the subagents.
 */
export function sideKey(state: State, key: Key): boolean {
  const view = openView(state);
  const g = geometry(state);
  if (!view?.side || !g.side) return false;
  const actions = state.settings.bindings.get(chord(key)) ?? [];
  const has = (...names: Action[]) => names.some((a) => actions.includes(a));
  if (has("cancel")) {
    closeSide(state);
    return true;
  }
  if (has("paneFocus")) {
    view.side.focus = g.side.full || !view.side.focus;
    return true;
  }
  if (!(view.side.focus || g.side.full)) return false;
  const page = Math.max(1, g.side.height - 3);
  const by = (
    [
      ["scrollUp", -1],
      ["up", -1],
      ["scrollDown", 1],
      ["down", 1],
      ["pageUp", -page],
      ["pageDown", page],
      ["top", -Infinity],
      ["bottom", Infinity],
    ] as const
  ).find(([a]) => has(a))?.[1];
  if (by !== undefined) {
    sideScroll(state, by);
    return true;
  }
  if (has("left", "right")) {
    stepSide(state, has("right") ? 1 : -1);
    return true;
  }
  return false;
}

/** A row's identity across widths: the item it belongs to. */
function anchor(row: Row | undefined): string | undefined {
  if (!row) return undefined;
  if (row.target) return row.target;
  const m = row.menu;
  if (m?.kind === "message") return `m:${m.id}`;
  if (m?.kind === "tool") return `t:${m.call}`;
  if (m?.kind === "prompt") return `p:${m.seq}`;
  if (m?.kind === "image") return `i:${m.path}`;
  return undefined;
}

/**
 * Runs a change that narrows or widens the transcript, then scrolls it back to the item that was
 * at its top, as far down that item as before. A transcript following its end keeps following.
 */
function keepPlace(state: State, view: SessionView, change: () => void) {
  if (view.scroll.follow) {
    change();
    return;
  }
  const before = transcriptWindow(state, geometry(state));
  change();
  const after = transcriptWindow(state, geometry(state));
  let at = before.top;
  while (at > 0 && !anchor(before.rows[at])) at--;
  const key = anchor(before.rows[at]);
  const span = (rows: Row[]) => {
    const first = rows.findIndex((r) => anchor(r) === key);
    return { first, length: rows.findLastIndex((r) => anchor(r) === key) - first + 1 };
  };
  const was = span(before.rows);
  const now = span(after.rows);
  let top = before.top;
  if (key && now.first !== -1) {
    const into = before.top - was.first;
    top =
      now.first + (into < was.length ? Math.round((into * now.length) / was.length) : now.length + into - was.length);
  }
  const unseen = Math.max(0, before.rows.length - view.scroll.seen);
  view.scroll = { follow: false, top: Math.max(0, top), seen: after.rows.length - unseen } satisfies Scroll;
}
