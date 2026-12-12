import { expect, test } from "bun:test";
import { dialFailure, retryAfter } from "../src/client/failures.ts";
import { RELAY_CLOSE } from "../src/wire/relay.ts";

test("each relay close reads as a plain sentence with a retry that fits it", () => {
  const said = Object.values(RELAY_CLOSE).map((c) => [c.code, dialFailure(c.reason)] as const);
  expect(said).toEqual([
    [4404, { text: "the core is offline or not connected to this relay", retry: "backoff" }],
    [4409, { text: "the relay took a newer connection in place of this one", retry: "backoff" }],
    [4429, { text: "the relay has had too many connections from here, so this waits a while", retry: "slow" }],
    [4408, { text: "the core did not answer through the relay in time", retry: "backoff" }],
    [4403, { text: "this relay does not serve this core", retry: "never" }],
    [4000, { text: "the relay closed a connection that was idle", retry: "now" }],
    [4413, { text: "the relay closed a connection that sent more than it holds", retry: "backoff" }],
  ]);
  expect(retryAfter(dialFailure(RELAY_CLOSE.tooMany.reason), 2000)).toBe(30_000);
  expect(retryAfter(dialFailure(RELAY_CLOSE.idle.reason), 2000)).toBe(0);
  expect(dialFailure("the connection failed").text).toBe("the core cannot be reached");
});
