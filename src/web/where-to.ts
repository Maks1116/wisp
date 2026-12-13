// DOM-free: the check before a new session goes to a worker.
import { folderProblem } from "../client/workers.ts";
import type { WorkerInfo } from "../protocol.ts";
import { slotOf } from "./cores.ts";
import type { WebState } from "./state.ts";

export const workersOf = (state: WebState, core: string | undefined): WorkerInfo[] => slotOf(state, core).workers ?? [];

/** The worker a new session goes to, checked before sending: a problem to say, or what to send. */
export function whereTo(state: WebState, core: string | undefined, name: string, cwd: string): { problem: string } | { worker?: string } {
  if (!name) return {};
  const worker = workersOf(state, core).find((w) => w.name === name);
  if (!worker) return { problem: `${name} is not connected to ${core ?? "this core"} now` };
  const problem = folderProblem(worker, cwd);
  return problem ? { problem } : { worker: worker.name };
}
