import type { CoreMessage, Event, SessionId } from "../protocol.ts";
import { LOW_WATER, type Peer } from "./peer.ts";
import { WispError, type Subscriber } from "./session.ts";

/** What a feed reads of a session: its id and its log, which only grows. */
export type FedSession = { id: SessionId; events: readonly Event[] };

/**
 * Sends a session's log to one peer from `from` on, as fast as the peer takes it, then follows it
 * live. Every event goes through one cursor into the log, so replayed and live events keep their
 * order however far behind the peer is. Deltas go out only once the cursor has caught up: the
 * finished message replaces the ones a lagging peer misses. `replayed` resolves once the events
 * stored at attach time are queued, so the reply to `attach` still comes after them. A feed ended
 * first (a later attach, a detach, the session deleted, the peer gone) rejects it with `cancelled`.
 */
export function feed(peer: Peer, session: FedSession, from: number): { subscriber: Subscriber; replayed: Promise<void> } {
  let next = from;
  const target = session.events.length;
  let done!: () => void;
  let cancel!: () => void;
  const replayed = new Promise<void>((resolve, reject) => {
    done = resolve;
    cancel = () => reject(new WispError("cancelled", "this replay was cut short: a later attach, a detach or the session's end replaced it"));
  });

  function more() {
    const events = session.events;
    while (!peer.dead && next < events.length && peer.backlog() < LOW_WATER) peer.send({ type: "event", session: session.id, event: events[next++]! });
    if (next >= target || peer.dead) done();
  }

  const subscriber: Subscriber = (message: CoreMessage) => {
    if (message.type === "event") return more();
    if (message.type === "delta" && next < session.events.length) return;
    peer.send(message);
  };
  peer.pumps.set(session.id, { more, cancel });
  more();
  return { subscriber, replayed };
}
