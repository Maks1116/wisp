import { KeyMismatch } from "../client/channel.ts";
import { Unpaired, type Connection } from "../client/connection.ts";
import { dialFailure } from "../client/failures.ts";
import { isCurrent } from "./cores.ts";
import { notice, type State } from "./state.ts";

/**
 * This machine's folder and home mean nothing to a core elsewhere: the folder the core started in
 * stands in for the one wisp started in, and paths are shortened by the core machine's home.
 */
export function elsewhere(state: State, welcome: Connection["welcome"]) {
  if (state.newCwd === state.cwd && !state.lending?.placed) state.newCwd = welcome.cwd;
  state.cwd = welcome.cwd;
  state.home = welcome.home;
}

/** How long a computer that refused this device is left before it is dialled again. */
export const REFUSED_MS = 60_000;

/**
 * Why the computer will not take this device as it is, or undefined when dialling again soon may
 * work. The wire tells three cases apart: another key answered, a computer with the pinned key does
 * not know this device (revoked there, or its devices were reset: the two look the same), and one
 * that waits for its owner to approve it.
 */
export function refusal(error: unknown, core = "the computer that runs Claude"): { text: string; state: "removed" | "waiting" | "refused" } | undefined {
  if (error instanceof KeyMismatch) return { text: error.message, state: "refused" };
  if (error instanceof Unpaired && /approved/.test(error.message)) return { text: `waiting for approval on ${core}`, state: "waiting" };
  if (error instanceof Unpaired) return { text: `${core} removed this device`, state: "removed" };
  const failed = dialFailure((error as Error)?.message ?? "");
  return failed.retry === "never" ? { text: `${core}: ${failed.text}`, state: "refused" } : undefined;
}

/** A refusal shown where the person is: the computer's state, and a notice the first time. The wait before dialling again. */
export function refusedNow(state: State, error: unknown, core?: string): number | undefined {
  const why = refusal(error, core);
  if (!why) return undefined;
  const was = state.connection.state;
  state.connection = { state: why.state, reason: why.text, retryAt: Date.now() + REFUSED_MS };
  const who = core ?? "this computer";
  const said = why.state === "removed" ? `${isCurrent(state) ? `${who} ` : ""}removed this device` : error instanceof KeyMismatch ? `${who} has another key: someone may be posing as it` : `${who} refused this device`;
  if (was !== why.state && why.state !== "waiting") notice(state, said, "warn", 20_000, isCurrent(state) ? `${state.settings.keys.forgetCore[0] ?? ""} - forget` : "/devices - forget");
  return REFUSED_MS;
}

/** A sleep that `wake` ends early, so stopping a link does not wait out its backoff. */
export function napper() {
  let wake: (() => void) | undefined;
  return {
    nap: (ms: number) => new Promise<void>((r) => {
      const timer = setTimeout(r, ms);
      wake = () => (clearTimeout(timer), r());
    }),
    wake: () => wake?.(),
  };
}
