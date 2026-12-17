import { homedir } from "node:os";
import { tooBroad } from "../client/places.ts";
import type { JoinTarget } from "../worker/join.ts";
import { Lent } from "../worker/lent.ts";
import type { FileRequest, Offer } from "../worker/transfer.ts";
import { scoped } from "./cores.ts";
import { offerDecided } from "./file-offers.ts";
import { shut } from "./pairings.ts";
import { isOwn } from "./reach.ts";
import { notice, type State } from "./state.ts";

export async function storedTarget(name: string, cwd: string): Promise<JoinTarget | undefined> {
  const [{ knownCores }, { clientFolder, deviceKey }, { realRoot }] = await Promise.all([
    import("../client/cores.ts"),
    import("../client/identity.ts"),
    import("../worker/paths.ts"),
  ]);
  const folder = clientFolder();
  const core = knownCores(folder).find((c) => c.name === name);
  return core && { core, keyPair: deviceKey(folder), root: realRoot(cwd) };
}

/** Lends again what was added for this core before, then keeps each change (kb/lent-folders.md). */
async function keepAdded(lent: Lent, core: string, stop: AbortSignal) {
  const [{ storedLent, keepLent }, { clientFolder }] = await Promise.all([
    import("../client/lent-store.ts"),
    import("../client/identity.ts"),
  ]);
  const folder = clientFolder();
  for (const path of storedLent(folder, core)) {
    try {
      lent.add(path);
    } catch {
      // Gone, or inside the folder lent now: left out, and dropped at the next change.
    }
  }
  const unwatch = lent.onChange((added) => keepLent(folder, core, added));
  stop.addEventListener("abort", unwatch, { once: true });
}

export async function lendHere(
  state: State,
  changed: () => void,
  key: string,
  name: string,
  signal?: AbortSignal,
  target?: JoinTarget,
) {
  if (!state.cores.has(key)) return;
  const at = scoped(state, key);
  if (at.lending) return;
  const again = target && { core: target.core, keyPair: target.keyPair, ...(target.name ? { name: target.name } : {}) };
  const move = (root: string) => {
    void share(state, at, changed, name, root, move, signal, again && { ...again, root });
  };
  await share(state, at, changed, name, target?.root ?? process.cwd(), move, signal, target);
}

/** Shares `cwd` in place of what this computer shared before. A home folder or a drive is refused. */
async function share(
  state: State,
  at: State,
  changed: () => void,
  name: string,
  cwd: string,
  move: (root: string) => void,
  signal?: AbortSignal,
  target?: JoinTarget,
) {
  at.lending?.stop?.();
  const broad = tooBroad(cwd, homedir());
  if (broad) {
    at.lending = { root: cwd, refused: true, broad: true, move };
    target?.first?.close();
    const why = `not shared: open wisp in a project folder, not ${broad.replace(/^it is /, "")}`;
    notice(state, why, "warn", 20_000, `${state.settings.keys.newFolder[0] ?? ""} - new folder here`);
    changed();
    return;
  }
  let to: JoinTarget | undefined;
  try {
    const { realRoot } = await import("../worker/paths.ts");
    to = target ? { ...target, root: realRoot(target.root) } : await storedTarget(name, cwd);
  } catch {
    notice(state, `no folder ${cwd}`, "warn", 8000);
    return changed();
  }
  if (!to) return;
  if (state.notice?.text.startsWith("not shared:")) state.notice = undefined;
  const stop = new AbortController();
  signal?.addEventListener("abort", () => stop.abort(), { once: true });
  const lent = to.lent?.root === to.root ? to.lent : new Lent(to.root);
  await keepAdded(lent, to.core.key, stop.signal);
  at.lending = { root: to.root, stop: () => stop.abort(), move, lent };
  changed();
  const { startWorker } = await import("../worker/join.ts");
  const files = {
    decide: (o: Offer) => offerDecided(state, o, changed),
    ask: (r: FileRequest) => offerDecided(state, r, changed),
    acceptFrom: to.acceptFrom ?? [],
  };
  const why = await startWorker({ ...to, client: "wisp", note: () => {}, signal: stop.signal, files, lent });
  if (stop.signal.aborted) return;
  const shared = at.lending?.placed;
  at.lending = { root: to.root, refused: true, move };
  if ((shared || isOwn(at)) && !shut(at)) notice(state, `folder no longer shared with ${name}: ${why}`, "warn", 20_000);
  changed();
}
