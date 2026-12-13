import { RELAY_CLOSE } from "../wire/relay.ts";

/** `slow`: not before half a minute. `never`: not without the person doing something. */
export type Failure = { text: string; retry: "now" | "backoff" | "slow" | "never" };

const RELAY: [string, Failure][] = [
  [RELAY_CLOSE.notConnected.reason, { text: "it is offline or not connected to this relay", retry: "backoff" }],
  [RELAY_CLOSE.replaced.reason, { text: "the relay took a newer connection in place of this one", retry: "backoff" }],
  [
    RELAY_CLOSE.tooMany.reason,
    { text: "the relay has had too many connections from here, so this waits a while", retry: "slow" },
  ],
  [RELAY_CLOSE.notPickedUp.reason, { text: "it did not answer through the relay in time", retry: "backoff" }],
  [RELAY_CLOSE.notAllowed.reason, { text: "this relay does not serve that computer", retry: "never" }],
  [RELAY_CLOSE.idle.reason, { text: "the relay closed a connection that was idle", retry: "now" }],
  [
    "the core did not answer",
    { text: "the computer took the connection but did not answer, so this connects again", retry: "backoff" },
  ],
  [
    "the core went silent",
    { text: "nothing came from the computer for over a minute, so this connects again", retry: "now" },
  ],
  [
    RELAY_CLOSE.tooFast.reason,
    { text: "the relay closed a connection that sent more than it holds", retry: "backoff" },
  ],
];

export function dialFailure(message: string): Failure {
  const known = knownFailure(message);
  if (known) return known;
  if (/connection failed|closed the connection/.test(message))
    return { text: "it cannot be reached", retry: "backoff" };
  return { text: message, retry: "backoff" };
}

export function knownFailure(message: string | undefined): Failure | undefined {
  for (const [reason, failure] of RELAY) if (message?.includes(reason)) return failure;
  return undefined;
}

export function retryAfter(failure: Failure, backoffMs: number): number {
  if (failure.retry === "now") return 0;
  if (failure.retry === "slow") return Math.max(30_000, backoffMs);
  return backoffMs;
}
