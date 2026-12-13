// Forgetting a computer this device is paired with, from inside the client: the computer is told
// when it can be reached, and the pairing goes from this device's store whatever it says.
import { unpairFrom } from "../client/channel.ts";
import { forgetCore, knownCores } from "../client/cores.ts";
import { clientFolder, deviceKey } from "../client/identity.ts";
import { scoped } from "./cores.ts";
import { notice, type State } from "./state.ts";

/** The key a stored pairing is open under in this client, when it is open. */
export const keyOfName = (state: State, name: string): string | undefined => [...state.cores.entries()].find(([, c]) => c.core === name)?.[0];

/** This device's own pairings, as `wisp cores` lists them. */
export const pairingsHere = (folder = clientFolder()) => knownCores(folder).map((c) => ({ name: c.name, addresses: c.addresses }));

/**
 * Forgets `name`: its shared folder stops, the computer is asked to forget this device, the pairing
 * is deleted here, and `drop` takes its link away. True when it was the last thing shown.
 */
export async function forgetPairing(state: State, name: string, changed: () => void, drop: (key: string) => boolean, folder = clientFolder()): Promise<boolean> {
  const key = keyOfName(state, name);
  const at = key === undefined ? undefined : scoped(state, key);
  at?.lending?.stop?.();
  const removed = at?.connection.state === "removed";
  notice(state, removed ? `forgetting ${name}` : `asking ${name} to forget this device`, "textDim", 6000);
  changed();
  const core = knownCores(folder).find((c) => c.name === name);
  const told = core && !removed ? await unpairFrom(core, deviceKey(folder), "wisp", 4000).catch(() => false) : false;
  forgetCore(folder, name);
  const last = key !== undefined && drop(key);
  if (state.devicesView) state.devicesView.pairings = state.pairings?.() ?? [];
  if (state.devicesView?.selected === `pairing.${name}`) state.devicesView.selected = undefined;
  notice(state, told || removed ? `forgot ${name}` : `forgot ${name}. It could not be reached, so it may still list this device`, told || removed ? "success" : "warn", 10_000);
  changed();
  return last;
}
