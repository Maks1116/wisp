// The folders this computer lends, added and taken back from the sidebar (kb/lent-folders.md).
// Only the person at the computer changes them: the owner's screen shows them, read only.

import * as ed from "./editor.ts";
import { pickPlace } from "./places.ts";
import { ownWorker } from "./reach.ts";
import { notice, type State } from "./state.ts";
import { geometry } from "./views/frame.ts";

/** Whether the picked folder is on this screen's own computer, so a typed `a` or `x` is a key, not text. */
export function lendsPicked(state: State): boolean {
  const own = ownWorker(state);
  return !!state.lending?.lent && state.newWorker !== undefined && own?.name === state.newWorker;
}

/** The picked computer's lent folders when they are this screen's own, else a notice and undefined. */
function mine(state: State) {
  const worker = state.newWorker;
  const own = ownWorker(state);
  const lent = state.lending?.lent;
  if (worker !== undefined && own?.name === worker && lent) return { worker, lent };
  if (worker === undefined) notice(state, "a session here takes another folder with /add-dir", "warn", 6000);
  else notice(state, `only the person at ${worker} adds its folders`, "warn", 6000);
  return undefined;
}

/** Asks for a path under the picked computer's row. */
export function startAddFolder(state: State) {
  const at = mine(state);
  if (!at) return;
  state.sidebar = true;
  if (!geometry(state).sidebar) return notice(state, "too narrow to add a folder here", "warn");
  const place = { worker: at.worker, cwd: at.lent.root };
  state.newFolder = { core: state.at, place, editor: ed.emptyEditor(), computer: true, lend: true };
}

/** Lends `path` too, from the first folder when relative, `~` for home, then picks it. */
export function addLentFolder(state: State, path: string) {
  const at = mine(state);
  if (!at) return;
  try {
    const real = at.lent.add(path);
    pickPlace(state, state.at, { worker: at.worker, cwd: real });
    state.placeFocus = true;
    notice(state, `lent too: ${real}`, "success", 6000);
  } catch (error) {
    notice(state, (error as Error).message, "warn", 6000);
  }
}

/** Takes back the picked folder. The one wisp was opened in stays: /folder moves it. */
export function removeLentFolder(state: State) {
  const at = mine(state);
  if (!at) return;
  const cwd = state.newCwd;
  if (cwd === at.lent.root) return notice(state, "the first folder stays lent", "warn", 6000, "/folder PATH - another");
  if (!at.lent.remove(cwd)) return notice(state, `not an added folder: ${cwd}`, "warn", 6000);
  pickPlace(state, state.at, { worker: at.worker, cwd: at.lent.root });
  state.placeFocus = true;
  notice(state, `no longer lent: ${cwd}`, "textDim", 6000);
}
