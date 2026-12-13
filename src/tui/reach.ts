// A device of `own` reach lends a folder to a core and may use only the sessions on that folder.
// The client shapes itself for that one job, and a device of any reach that offers a worker starts
// its new sessions there by default.
import type { Action } from "./defaults.ts";
import { notice, type State } from "./state.ts";
import type { WorkerInfo } from "../protocol.ts";
import { replyText } from "../client/reach.ts";

export const isOwn = (state: State) => state.reach === "own";

/** This device's own worker on the open core, when it offers one now. */
export function ownWorker(state: State): WorkerInfo | undefined {
  const listed = state.device ? state.workers?.find((w) => w.device === state.device!.id) : undefined;
  // A core tells an own device of its worker only when it joins: one lent from this process knows itself.
  const lent = state.lending;
  return listed ?? (lent?.name ? { name: lent.name, os: process.platform, root: lent.root, device: state.device?.id ?? "" } : undefined);
}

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

/** An `own` device's new session needs its folder lent first: whether that is so now. */
export const needsLend = (state: State) => isOwn(state) && !ownWorker(state) && !state.lending;

const OWN_CLOSED: Partial<Record<Action, string>> = {
  devices: "this computer lends a folder, so devices are managed on the computer that runs Claude",
  invite: "this computer lends a folder, so invites are made on the computer that runs Claude",
  profilePicker: "the accounts belong to the computer that runs Claude, so they are picked there",
  pickWorker: "there is only this machine: Claude works in the folder this computer lends",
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
