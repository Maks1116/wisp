// DOM-free: the folder a new session starts in, picked in the session list, and checked before it is sent.
import { computers, type Computer } from "../client/places.ts";
import { folderProblem } from "../client/workers.ts";
import type { WorkerInfo } from "../protocol.ts";
import { ownCore, slotOf } from "./cores.ts";
import { notice, type WebState } from "./state.ts";

export const workersOf = (state: WebState, core: string | undefined): WorkerInfo[] => slotOf(state, core).workers ?? [];

/** One core's computers, each with its folders and the sessions in them, as the list shows them. */
export function placesOn(state: WebState, core: string): Computer[] {
  const slot = slotOf(state, core);
  return computers({
    core: slot.welcome?.name || core,
    coreHome: slot.welcome?.home ?? "",
    sessions: slot.sessions.filter((s) => !s.archived).sort((a, b) => b.updatedAt - a.updatedAt),
    workers: slot.workers ?? [],
    ...(slot.welcome?.device ? { device: slot.welcome.device.id } : {}),
    local: false,
    guest: ownCore(slot),
  });
}

/** The computer a new session goes to, checked before sending: a problem to say, or what to send. */
export function whereTo(state: WebState, core: string | undefined, name: string, cwd: string): { problem: string } | { worker?: string } {
  if (!name) return {};
  const worker = workersOf(state, core).find((w) => w.name === name);
  if (!worker) return { problem: `${name} is away now: pick a folder on a computer that is here` };
  const problem = folderProblem(worker, cwd);
  return problem ? { problem } : { worker: worker.name };
}

type Pushed = { type: "worker_joined"; name: string; os: string; root: string; device: string; first: boolean } | { type: "worker_left"; name: string; device: string } | { type: "worker_replaced"; message: string };

/** A computer joining, leaving or replaced: it appears in the list, or reads as away there, with a short notice. */
export function workerPushed(state: WebState, push: Pushed) {
  if (push.type === "worker_replaced") return notice(state, push.message, "warn", 8000);
  const others = (state.workers ?? []).filter((w) => w.name !== push.name);
  if (push.type === "worker_left") return (state.workers = others), notice(state, `${push.name} is away`, "info", 4000);
  const { type: _, first, ...worker } = push;
  state.workers = [...others, worker];
  notice(state, first ? `${push.name} joined, with ${push.root}` : `${push.name} is back`, "info", 4000);
}

/** A folder picked in the list: the form below starts the next session there, on that computer. */
export function pickWhere(state: WebState, core: string, worker: string, cwd: string) {
  state.where = { core, worker, cwd };
  state.core = core;
}

/** The new-session form's folder: the one picked in the list on the shown core, else the core's own folder. */
export function pickedFolder(state: WebState): { worker: string; cwd: string; on: string } {
  const slot = slotOf(state, state.core);
  // A guest has no folder on the computer that runs Claude: its own computer's folder comes first.
  const mine = slot.welcome?.reach === "own" ? placesOn(state, state.core ?? "")[0] : undefined;
  const w = state.where?.core === state.core ? state.where : mine?.folders[0] ? { worker: mine.worker ?? "", cwd: mine.folders[0].cwd } : undefined;
  return { worker: w?.worker ?? "", cwd: w?.cwd ?? slot.welcome?.cwd ?? "", on: w?.worker || slot.welcome?.name || state.core || "" };
}
