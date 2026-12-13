import { homedir } from "node:os";
import { tooBroad } from "../client/places.ts";
import type { JoinTarget } from "../worker/join.ts";
import { scoped } from "./cores.ts";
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
  const cwd = target?.root ?? process.cwd();
  const broad = tooBroad(cwd, homedir());
  if (broad) {
    at.lending = { root: cwd, refused: true };
    target?.first?.close();
    notice(state, `not shared: open wisp in a project folder, not ${broad.replace(/^it is /, "")}`, "warn", 20_000);
    changed();
    return;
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
  if ((shared || isOwn(at)) && !shut(at)) notice(state, `folder no longer shared with ${name}: ${why}`, "warn", 20_000);
  changed();
}
