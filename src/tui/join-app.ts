import type { JoinTarget } from "../worker/join.ts";
import { switchCore } from "./cores.ts";
import { joinFailed } from "./join-view.ts";
import { notice, type Effect, type State } from "./state.ts";
import { lentOffered } from "./workers.ts";

let paired: JoinTarget | undefined;

/** A core already paired, to lend `cwd` to it from the client. */
async function storedTarget(name: string, cwd: string): Promise<JoinTarget | undefined> {
  const [{ knownCores }, { clientFolder, deviceKey }, { realRoot }] = await Promise.all([import("../client/cores.ts"), import("../client/identity.ts"), import("../worker/paths.ts")]);
  const folder = clientFolder();
  const core = knownCores(folder).find((c) => c.name === name);
  return core && { core, keyPair: deviceKey(folder), root: realRoot(cwd) };
}

/**
 * Runs /join's effects in the client: pairing with the invite, then the new core added beside the
 * others and shown, with this folder lent to it when asked. Failures stay on the view.
 */
export async function runJoinEffect(state: State, effect: Extract<Effect, { kind: "pairInvite" | "joined" }>, changed: () => void, add: (name: string) => void) {
  const view = state.joinView;
  if (!view) return;
  if (effect.kind === "pairInvite") {
    const { pairInvite } = await import("./join.ts");
    const got = await pairInvite(effect.ticket, view.cwd);
    if ("problem" in got) joinFailed(view, got.problem);
    else [paired, view.step, view.core, view.own] = [got, "lend", got.core.name, got.first?.welcome.reach === "own"];
    return changed();
  }
  const target = view.here ? (effect.lend ? await storedTarget(view.core ?? "", view.cwd) : undefined) : paired;
  paired = undefined;
  state.joinView = undefined;
  if (!target) return changed();
  if (!effect.lend) target.first?.close();
  if (!view.here && !state.cores.has(target.core.name)) add(target.core.name);
  if (!view.here) switchCore(state, target.core.name);
  if (effect.lend) {
    const { startWorker } = await import("../worker/join.ts");
    state.lending = { root: target.root };
    void startWorker({ ...target, client: "wisp ui", offered: (name) => (lentOffered(state, name), changed()), note: (line) => (notice(state, line, "textMute", 4000), changed()) }).then((why) => (notice(state, `this folder is no longer lent: ${why}`, "warn", 20_000), changed()));
  }
  if (!view.here) notice(state, `joined ${target.core.name}`);
  changed();
}
