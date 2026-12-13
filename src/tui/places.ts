import { samePlace, type Place } from "../client/places.ts";
import { openOn, switchCore } from "./cores.ts";
import type { Effect, State } from "./state.ts";
import { sidebarRows } from "./views/sidebar.ts";

/** A folder picked in the sidebar: the next prompt starts a session there, on that computer. */
export function pickPlace(state: State, core: string, place: Place) {
  switchCore(state, core);
  state.open = undefined;
  state.newWorker = place.worker;
  state.newCwd = place.cwd;
}

/** The session keys move through the sidebar's folders and sessions, in its order, across cores. */
export function stepPlace(state: State, dir: 1 | -1, effects: Effect[]): boolean {
  const stops = sidebarRows(state, 80).filter((r) => r.core !== undefined && (r.session || r.place));
  if (!stops.length) return true;
  const chosen = { ...(state.newWorker ? { worker: state.newWorker } : {}), cwd: state.newCwd };
  const at = stops.findIndex((r) => r.core === state.at && (state.open === undefined ? samePlace(r.place, chosen) : r.session === state.open));
  const next = stops[(at + dir + stops.length) % stops.length]!;
  if (next.place) return pickPlace(state, next.core!, next.place), true;
  return openOn(state, next.core!, next.session!, effects);
}
