// DOM-free: the check before a new session goes to a worker.
import { folderProblem } from "../client/workers.ts";
import type { WorkerInfo } from "../protocol.ts";
import { slotOf } from "./cores.ts";
import { notice, type WebState } from "./state.ts";

export const workersOf = (state: WebState, core: string | undefined): WorkerInfo[] => slotOf(state, core).workers ?? [];

/** The worker a new session goes to, checked before sending: a problem to say, or what to send. The place a notice chose is used up. */
export function whereTo(state: WebState, core: string | undefined, name: string, cwd: string): { problem: string } | { worker?: string } {
  state.where = undefined;
  if (!name) return {};
  const worker = workersOf(state, core).find((w) => w.name === name);
  if (!worker) return { problem: `${name} is not connected to ${core ?? "this core"} now` };
  const problem = folderProblem(worker, cwd);
  return problem ? { problem } : { worker: worker.name };
}

type Pushed = { type: "worker_joined"; name: string; os: string; root: string; device: string; first: boolean } | { type: "worker_left"; name: string; device: string } | { type: "worker_replaced"; message: string };

/** A worker joining, leaving or replaced. A first join is a notice a tap acts on, the rest are short. */
export function workerPushed(state: WebState, push: Pushed) {
  if (push.type === "worker_replaced") return notice(state, push.message, "warn", 8000);
  const others = (state.workers ?? []).filter((w) => w.name !== push.name);
  if (push.type === "worker_left") return (state.workers = others), notice(state, `${push.name} left`, "info", 4000);
  const { type: _, first, ...worker } = push;
  state.workers = [...others, worker];
  if (!first) return notice(state, `${push.name} is back`, "info", 3000);
  notice(state, `${push.name} joined with ${push.root}`, "info", JOINED_MS);
  state.notice!.act = { core: state.core!, worker: push.name };
}

/** How long a joined notice stays to be tapped. */
export const JOINED_MS = 30_000;

/** The tapped notice's worker becomes the form's choice, on its core. */
export function chooseWhere(state: WebState, core: string, worker: string) {
  state.where = { core, worker };
  state.core = core;
}

/** The folder the form starts with: the chosen worker's root, when there is one. */
export const whereRoot = (state: WebState) => (state.where?.core === state.core ? workersOf(state, state.core).find((w) => w.name === state.where!.worker)?.root : undefined);
