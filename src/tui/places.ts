import { type Place, samePlace } from "../client/places.ts";
import { openOn, switchCore } from "./cores.ts";
import type { Effect, State } from "./state.ts";
import { geometry } from "./views/frame.ts";
import { pinSidebar, revealSidebar, sidebarRows, sidebarWindow } from "./views/sidebar.ts";

/** A folder picked in the sidebar: the next prompt starts a session there, on that computer. */
export function pickPlace(state: State, core: string, place: Place, computer = false) {
  switchCore(state, core);
  state.open = undefined;
  state.onComputer = computer || undefined;
  state.newWorker = place.worker;
  state.newCwd = place.cwd;
}

/** The session keys move through the sidebar's folders and sessions, in its order, across cores. */
export function stepPlace(state: State, dir: 1 | -1, effects: Effect[]): boolean {
  return keepSidebar(state, () => step(state, dir, effects));
}

/**
 * Runs a change to what is picked in the sidebar, keeping its list where it was, on the same rows,
 * and scrolling it the least that brings the new pick into view.
 */
export function keepSidebar(state: State, change: () => boolean): boolean {
  const g = geometry(state).sidebar;
  if (!g) return change();
  const width = g.width - 3;
  const before = sidebarRows(state, width);
  pinSidebar(state, before, sidebarWindow(state, before, g.list));
  const pin = { top: state.sidebarTop, anchor: state.sidebarAnchor };
  const done = change();
  state.sidebarTop = pin.top;
  state.sidebarAnchor = pin.anchor;
  const list = geometry(state).sidebar?.list ?? g.list;
  const after = sidebarRows(state, width);
  revealSidebar(state, after, list, sidebarWindow(state, after, list));
  return done;
}

function step(state: State, dir: 1 | -1, effects: Effect[]): boolean {
  const stops = sidebarRows(state, 80).filter((r) => r.core !== undefined && (r.session || r.place));
  if (!stops.length) return true;
  const chosen = { ...(state.newWorker ? { worker: state.newWorker } : {}), cwd: state.newCwd };
  const here = (r: (typeof stops)[number]) => {
    if (state.open === undefined) return samePlace(r.place, chosen) && !!r.computer === !!state.onComputer;
    return r.session === state.open;
  };
  const at = stops.findIndex((r) => r.core === state.at && here(r));
  const next = stops[(at + dir + stops.length) % stops.length]!;
  if (next.place) {
    pickPlace(state, next.core!, next.place, next.computer);
    state.placeFocus = true;
    return true;
  }
  return openOn(state, next.core!, next.session!, effects);
}
