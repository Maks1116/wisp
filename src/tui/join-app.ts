import type { JoinTarget } from "../worker/join.ts";
import { switchCore } from "./cores.ts";
import { joinFailed } from "./join-view.ts";
import { notice, type Effect, type State } from "./state.ts";

let paired: JoinTarget | undefined;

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
    else [paired, view.step, view.core] = [got, "lend", got.core.name];
    return changed();
  }
  const target = paired;
  paired = undefined;
  state.joinView = undefined;
  if (!target) return changed();
  if (!effect.lend) target.first?.close();
  if (!state.cores.has(target.core.name)) add(target.core.name);
  switchCore(state, target.core.name);
  if (effect.lend) {
    const { startWorker } = await import("../worker/join.ts");
    state.lending = { root: target.root };
    void startWorker({ ...target, client: "wisp ui", note: (line) => (notice(state, line, "textMute", 4000), changed()) }).then((why) => (notice(state, `this folder is no longer lent: ${why}`, "warn", 20_000), changed()));
  }
  notice(state, `joined ${target.core.name}`);
  changed();
}
