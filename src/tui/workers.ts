import { folderProblem, isAway, osName, whereRuns, workersNow } from "../client/workers.ts";
import type { CoreInfo, WorkerInfo } from "../protocol.ts";
import { notice, type PanelRow, type SessionView, type State } from "./state.ts";

/** The workers the core says are connected now. Its `core_info`, asked on connecting and pushed on each change, carries them. */
export function workersArrived(state: State, info: CoreInfo) {
  state.workers = workersNow(state.workers, info.workers, state.local);
}

const named = (state: State, name: string | undefined) => (name === undefined ? undefined : state.workers?.find((w) => w.name === name));

/** The `/worker` list: this machine first, then each connected worker with its OS and folder. */
export function workerRows(state: State): PanelRow[] {
  return [
    { id: "", label: "this machine", description: state.cwd, current: state.newWorker === undefined },
    ...(state.workers ?? []).map((w) => ({ id: w.name, label: w.name, description: `${osName(w.os).padEnd(10)}${w.root}`, current: w.name === state.newWorker })),
  ];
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
  return { text: whereRuns(name, os), away: isAway(state.workers, name) };
}

export type { WorkerInfo };
