// Opening wisp in a folder on a paired computer makes that folder available to the computer that
// runs Claude, for as long as wisp is open, when the device may offer one. No question is asked.
import { homedir } from "node:os";
import { tooBroad } from "../client/places.ts";
import type { JoinTarget } from "../worker/join.ts";
import { scoped } from "./cores.ts";
import { isOwn } from "./reach.ts";
import { shut } from "./pairings.ts";
import { notice, type State } from "./state.ts";

/** A computer already paired, by the name it is kept under, to make `cwd` available to. */
export async function storedTarget(name: string, cwd: string): Promise<JoinTarget | undefined> {
  const [{ knownCores }, { clientFolder, deviceKey }, { realRoot }] = await Promise.all([import("../client/cores.ts"), import("../client/identity.ts"), import("../worker/paths.ts")]);
  const folder = clientFolder();
  const core = knownCores(folder).find((c) => c.name === name);
  return core && { core, keyPair: deviceKey(folder), root: realRoot(cwd) };
}

/**
 * Makes this folder available to the computer under `key` while wisp runs. A device without the
 * right to is refused by the computer, and nothing is said unless it is a guest, which has nothing
 * else to do. A folder plainly too broad is not shared, and the notice says how to pick one.
 */
export async function lendHere(state: State, changed: () => void, key: string, name: string, signal?: AbortSignal, target?: JoinTarget) {
  if (!state.cores.has(key)) return;
  const at = scoped(state, key);
  if (at.lending) return;
  const cwd = target?.root ?? process.cwd();
  const broad = tooBroad(cwd, homedir());
  if (broad) {
    at.lending = { root: cwd, refused: true };
    target?.first?.close();
    return void (notice(state, `this folder is not shared with ${name} because ${broad}: open wisp in a project folder instead`, "warn", 20_000), changed());
  }
  const to = target ?? (await storedTarget(name, cwd));
  if (!to) return;
  const stop = new AbortController();
  signal?.addEventListener("abort", () => stop.abort(), { once: true });
  at.lending = { root: to.root, stop: () => stop.abort() };
  const { startWorker } = await import("../worker/join.ts");
  const why = await startWorker({ ...to, client: "wisp", note: () => {}, signal: stop.signal });
  if (stop.signal.aborted) return;
  const shared = at.lending?.placed;
  at.lending = { root: to.root, refused: true };
  if ((shared || isOwn(at)) && !shut(at)) notice(state, `this folder is no longer available to ${name}: ${why}`, "warn", 20_000);
  changed();
}
