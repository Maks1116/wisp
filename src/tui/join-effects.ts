import { joinInput, joinView } from "./join-view.ts";
import type { Input } from "./keys.ts";
import type { Effect, State } from "./state.ts";

/** `/join` in the client: the first-run view over the pane, for pasting another invite. */
export function openJoin(state: State) {
  state.settingsView = undefined;
  state.devicesView = undefined;
  state.help = false;
  state.panel = undefined;
  state.joinView = joinView(false, false, process.cwd());
}

/** An `own` device with no folder lent: the lend question over the pane, for the open core. */
export function offerLend(state: State) {
  if (state.joinView || state.settingsView || state.devicesView) return;
  state.joinView = { ...joinView(false, false, process.cwd()), step: "lend", here: true, own: true, core: state.core || state.at };
}

/** A key or paste on /join, and what it asks the app to run. */
export function joinEffects(state: State, input: Extract<Input, { type: "key" | "paste" }>): Effect[] {
  const out = joinInput(state.joinView!, input);
  if (!out) return [];
  if (out.kind === "pair") return [{ kind: "pairInvite", ticket: out.ticket }];
  if (out.kind === "lend") return [{ kind: "joined", lend: out.lend }];
  state.joinView = undefined;
  return [];
}
