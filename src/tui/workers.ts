import { isCurrent, switchCore } from "./cores.ts";
import { isOwn, needsLend, ownRefuses, ownWorker, placeOwn } from "./reach.ts";
import { offerLend } from "./join-effects.ts";
import { folderProblem, isAway, osName, whereRuns, workersNow } from "../client/workers.ts";
import type { CoreInfo, WorkerInfo } from "../protocol.ts";
import { notice, type PanelRow, type SessionView, type State } from "./state.ts";

/** The workers the core says are connected now. Its `core_info`, asked on connecting and pushed on each change, carries them. */
export function workersArrived(state: State, info: CoreInfo) {
  // A device of own reach may be told only of its own worker, by push: a list without it keeps it.
  state.workers = isOwn(state) && !info.workers ? (state.workers ?? []) : workersNow(state.workers, info.workers, state.local);
  placeLent(state);
  placeOwn(state);
  if (needsLend(state) && isCurrent(state)) offerLend(state);
}

const named = (state: State, name: string | undefined) => (name === undefined ? undefined : (state.workers?.find((w) => w.name === name) ?? [ownWorker(state)].find((w) => w?.name === name)));

/** The `/worker` list: this machine first, then each connected worker with its OS and folder. */
export function workerRows(state: State): PanelRow[] {
  return [
    { id: "", label: "this machine", description: state.cwd, current: state.newWorker === undefined },
    ...(state.workers ?? []).map((w) => ({ id: w.name, label: w.name, description: `${osName(w.os).padEnd(10)}${w.root}`, current: w.name === state.newWorker })),
  ];
}

type Pushed = { type: "worker_joined"; name: string; os: string; root: string; device: string; first: boolean } | { type: "worker_left"; name: string; device: string } | { type: "worker_replaced"; message: string };

/**
 * A worker joining, leaving or replaced, as the core tells it. A first join is a notice that enter
 * acts on, for `joinedNoticeSeconds`. A rejoin and a leaving are quiet. The list follows, so a
 * session on a worker that left reads as away.
 */
export function workerPushed(state: State, push: Pushed) {
  if (push.type === "worker_replaced") return notice(state, push.message, "warn", 8000);
  const others = (state.workers ?? []).filter((w) => w.name !== push.name);
  if (push.type === "worker_left") {
    state.workers = others;
    return notice(state, `${push.name} left`, "textMute", 4000);
  }
  const { type: _, first, ...worker } = push;
  state.workers = [...others, worker];
  placeOwn(state);
  if (state.joinView?.here && ownWorker(state)) state.joinView = undefined;
  if (placeLent(state) || worker.device === state.device?.id) return notice(state, `this folder is lent as ${push.name}`, "textMute", 4000);
  if (!first) return notice(state, `${push.name} is back`, "textMute", 3000);
  notice(state, `${push.name} joined with ${push.root}`, "accent", state.settings.layout.joinedNoticeSeconds * 1000, `${state.settings.keys.send[0] ?? "enter"} - session there`);
  state.notice!.act = { core: state.at, worker: push.name, root: push.root };
}

/** The worker lent from this process is offered under `name`: the client places new sessions on it. */
export function lentOffered(state: State, name: string) {
  if (!state.lending) return;
  state.lending.name = name;
  placeLent(state);
  placeOwn(state);
  if (state.joinView?.here) state.joinView = undefined;
  notice(state, `this folder is lent as ${name}`, "textMute", 4000);
}

/** Under `wisp join`, the first time this device's own worker for the lent folder is listed: the new session goes there. */
function placeLent(state: State): boolean {
  const lent = state.lending;
  const mine = ownWorker(state);
  const own = lent && !lent.placed && mine?.root === lent.root ? mine : undefined;
  if (!own || !lent) return false;
  lent.placed = true;
  state.open = undefined;
  state.newWorker = own.name;
  state.newCwd = own.root;
  return true;
}

/** Enter on an empty prompt while a joined notice shows: a new session on that worker, in its root. */
export function actOnJoined(state: State): boolean {
  const act = state.notice?.act;
  if (!act || state.notice!.until <= state.now) return false;
  switchCore(state, act.core);
  pickWorker(state, act.worker, act.root);
  return true;
}

/** Picks where the next new session runs, its folder the worker's own, and shows that new session. */
export function pickWorker(state: State, name: string, folder?: string) {
  const worker = named(state, name);
  if (!worker) {
    state.newWorker = undefined;
    state.newCwd = state.cwd;
  } else {
    state.newWorker = worker.name;
    state.newCwd = folder ?? worker.root;
  }
  state.open = undefined;
  notice(state, worker ? `the next session runs on ${whereRuns(worker.name, worker.os)}, in ${state.newCwd}` : "the next session runs on this machine");
}

/** `/worker NAME [FOLDER]` typed out. True when the text was one, said or refused in a notice. */
export function workerCommand(state: State, text: string): boolean {
  const m = /^\/worker\s+(\S+)(?:\s+(.+))?$/s.exec(text.trim());
  if (!m) return false;
  if (ownRefuses(state, "pickWorker")) return true;
  const [, name, folder] = m as unknown as [string, string, string | undefined];
  if (name === "here") return pickWorker(state, ""), true;
  const worker = named(state, name);
  if (!worker) return notice(state, `no worker named ${name} is connected`, "warn", 6000), true;
  const problem = folder ? folderProblem(worker, folder) : undefined;
  if (problem) return notice(state, problem, "warn", 8000), true;
  pickWorker(state, worker.name, folder?.trim());
  return true;
}

/** Why the next new session cannot start where it is meant to, or undefined. */
export function workerProblem(state: State): string | undefined {
  if (state.newWorker === undefined) return undefined;
  const worker = named(state, state.newWorker);
  if (!worker) return `${state.newWorker} is not connected now: /worker picks another place`;
  return folderProblem(worker, state.newCwd);
}

/** Where a session runs, when on a worker: its name and OS, and whether it is away. Undefined on the core's machine. */
export function sessionWorker(state: State, view: SessionView | undefined, name = view?.transcript.worker?.name): { text: string; away: boolean } | undefined {
  if (!name) return undefined;
  const os = view?.transcript.worker?.os ?? named(state, name)?.os;
  return { text: whereRuns(name, os), away: isAway(state.workers, name) && ownWorker(state)?.name !== name };
}

export type { WorkerInfo };
