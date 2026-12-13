import { KeyMismatch } from "../client/channel.ts";
import { Unpaired, type Connection } from "../client/connection.ts";
import { dialFailure } from "../client/failures.ts";
import type { State } from "./state.ts";

/**
 * This machine's folder and home mean nothing to a core elsewhere: the folder the core started in
 * stands in for the one wisp started in, and paths are shortened by the core machine's home.
 */
export function elsewhere(state: State, welcome: Connection["welcome"]) {
  if (state.newCwd === state.cwd && !state.lending?.placed) state.newCwd = welcome.cwd;
  state.cwd = welcome.cwd;
  state.home = welcome.home;
}

/** Why the core will never take this device as it is, or undefined when dialling again may work. */
export function refusal(error: unknown, core = "the core"): string | undefined {
  if (error instanceof KeyMismatch) return error.message;
  if (error instanceof Unpaired)
    return `${core} no longer knows this device: it was revoked there, or its devices were reset. Pair again with wisp pair, using a ticket from the core's devices screen.`;
  const failed = dialFailure((error as Error)?.message ?? "");
  return failed.retry === "never" ? `${core}: ${failed.text}` : undefined;
}
