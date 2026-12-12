import { RELAY_CLOSE } from "../wire/relay.ts";

/**
 * Why a dial failed, in a sentence for the person, and when to try again: `now`, after the usual
 * backoff, `slow` (not before half a minute), or `never` without the person doing something.
 */
export type Failure = { text: string; retry: "now" | "backoff" | "slow" | "never" };

const RELAY: [string, Failure][] = [
  [RELAY_CLOSE.notConnected.reason, { text: "the core is offline or not connected to this relay", retry: "backoff" }],
  [RELAY_CLOSE.replaced.reason, { text: "the relay took a newer connection in place of this one", retry: "backoff" }],
  [RELAY_CLOSE.tooMany.reason, { text: "the relay has had too many connections from here, so this waits a while", retry: "slow" }],
  [RELAY_CLOSE.notPickedUp.reason, { text: "the core did not answer through the relay in time", retry: "backoff" }],
  [RELAY_CLOSE.notAllowed.reason, { text: "this relay does not serve this core", retry: "never" }],
  [RELAY_CLOSE.idle.reason, { text: "the relay closed a connection that was idle", retry: "now" }],
  ["the core did not answer", { text: "the core took the connection but did not answer, so this connects again", retry: "backoff" }],
  ["the core went silent", { text: "nothing came from the core for over a minute, so this connects again", retry: "now" }],
  [RELAY_CLOSE.tooFast.reason, { text: "the relay closed a connection that sent more than it holds", retry: "backoff" }],
];

export function dialFailure(message: string): Failure {
  const known = knownFailure(message);
  if (known) return known;
  if (/connection failed|closed the connection/.test(message)) return { text: "the core cannot be reached", retry: "backoff" };
  return { text: message, retry: "backoff" };
}

/** Why a live connection ended, when it is one of the reasons said in a sentence here. */
export function knownFailure(message: string | undefined): Failure | undefined {
  for (const [reason, failure] of RELAY) if (message?.includes(reason)) return failure;
  return undefined;
}

/** How long to wait before the next try, from the attempt's place in the usual backoff. */
export function retryAfter(failure: Failure, backoffMs: number): number {
  return failure.retry === "now" ? 0 : failure.retry === "slow" ? Math.max(30_000, backoffMs) : backoffMs;
}
