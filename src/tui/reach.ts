// A guest (a device of `own` reach) works only on its own computer, and the client offers it
// nothing else. A device of any reach that shares a folder starts its new sessions there by default.
import type { Action } from "./defaults.ts";
import { notice, type State } from "./state.ts";
import type { WorkerInfo } from "../protocol.ts";
import { replyText } from "../client/reach.ts";

export const isOwn = (state: State) => state.reach === "own";

/** This device's own worker on the open core, when it offers one now. */
export const ownWorker = (state: State): WorkerInfo | undefined => (state.device ? state.workers?.find((w) => w.device === state.device!.id) : undefined);

/** Where a new session goes when nothing else is picked: this device's own worker and folder, else the core's folder. */
export function homePlace(state: State): [string | undefined, string] {
  const own = ownWorker(state);
  return own ? [own.name, own.root] : [undefined, state.cwd];
}

/** The first time a core lists this device's own worker, new sessions start there. An `own` device has nowhere else. */
export function placeOwn(state: State) {
  const own = ownWorker(state);
  if (!own) return;
  const move = isOwn(state) ? state.newWorker !== own.name : !state.ownPlaced && state.newWorker === undefined;
  if (move) [state.newWorker, state.newCwd] = [own.name, own.root];
  state.ownPlaced = true;
}

const OWN_CLOSED: Partial<Record<Action, string>> = {
  devices: "this computer is a guest, so devices are managed on the computer that runs Claude",
  invite: "this computer is a guest, so invites are made on the computer that runs Claude",
  profilePicker: "the accounts belong to the computer that runs Claude, so they are picked there",
};

/** What an `own` device may not do says why in a notice instead. True when it was refused. */
export function ownRefuses(state: State, action: Action): boolean {
  const why = isOwn(state) ? OWN_CLOSED[action] : undefined;
  if (why) notice(state, why, "textDim", 6000);
  return !!why;
}

/** Whether a command is offered at all: an `own` device is not offered what it may not do. */
export const offered = (state: State, action: Action) => !(isOwn(state) && action in OWN_CLOSED);

/** A `forbidden` reply in words: the core refused because of what this device may reach. */
export const forbiddenText = (state: State, code: string | undefined, message: string): string => replyText(isOwn(state), { code, message });
