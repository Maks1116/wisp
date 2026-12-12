import { MAX_LINE, type Actor, type CoreMessage, type SessionId } from "../protocol.ts";
import type { Subscriber } from "./session.ts";

/**
 * Bytes queued for one client past which a push drops it rather than queue further. Replays are
 * paced (see `feed`) and replies are not counted, so only live traffic to a reader that stopped
 * gets here, and the stall deadline usually comes first.
 */
export const MAX_BUFFERED = 4 * MAX_LINE;
/** The longest line a peer may send before it is let in: a hello with a ticket, or a reveal. */
export const EARLY_LINE = 8 * 1024;
/** A client with bytes queued that takes none of them for this long is dropped. */
export const STALL_MS = 30_000;
/** Queued bytes under which a paced replay sends more. */
export const LOW_WATER = 1024 * 1024;

/** A device approved to reach the core from elsewhere, as a connection knows it. */
export type DeviceRef = { id: string; name: string };

/**
 * One client connection, whatever carries it. `local`: on the core's own machine through the
 * Unix socket, where the OS already says who it is. Otherwise `device` names the approved device.
 */
export type Peer = {
  readonly local: boolean;
  device?: DeviceRef;
  /** Who requests on this connection act as, in the log. */
  by: Actor;
  greeted: boolean;
  dead: boolean;
  attached: Map<SessionId, Subscriber>;
  /** Paced replays, run again each time the queue falls under `LOW_WATER`. End them with `stopFeed`. */
  pumps: Map<SessionId, Pump>;
  /** Bytes queued and not yet taken by the transport. */
  backlog(): number;
  send(message: CoreMessage): void;
  /** Sends what is queued, then closes. */
  close(): void;
  /** Closes at once, for a client that broke the rules or was revoked. */
  drop(why: string): void;
};

/** A paced replay: `more` sends what the queue has room for, `cancel` ends it and settles its `attach`. */
export type Pump = { more(): void; cancel(): void };

/** Ends the paced replay of `session` on `peer`, if one runs. */
export function stopFeed(peer: Peer, session: SessionId) {
  peer.pumps.get(session)?.cancel();
  peer.pumps.delete(session);
}

/** Ends every paced replay on `peer`. */
export function stopFeeds(peer: Peer) {
  for (const pump of peer.pumps.values()) pump.cancel();
  peer.pumps.clear();
}

/** What a byte stream gives a peer: write as much as it can take, end politely, or cut. */
export type Stream = {
  write(bytes: Uint8Array): number;
  end(): void;
  terminate(): void;
};

export type StreamPeer = Peer & {
  /** Bytes that arrived. Whole lines go to `onLine`. */
  receive(chunk: Uint8Array): void;
  /** The stream can take more. */
  drain(): void;
};

/**
 * A peer over a byte stream of JSON lines: the Unix socket, or the plaintext inside an encrypted
 * channel. A line over `MAX_LINE` is answered with an error and skipped, so a client that sent too
 * big an image learns why and keeps its connection.
 */
export function streamPeer(
  stream: Stream,
  who: { local: boolean; device?: DeviceRef; by: Actor },
  events: { line(peer: StreamPeer, line: string): void; gone(peer: StreamPeer, why?: string): void },
  stallMs = STALL_MS,
): StreamPeer {
  let pieces: Buffer[] = [];
  let held = 0;
  let skipping = false;
  const output: Buffer[] = [];
  let queued = 0;
  let closing = false;
  let pumping = false;
  let progressAt = 0;
  let stallTimer: ReturnType<typeof setTimeout> | undefined;

  function flush() {
    while (output.length && !peer.dead) {
      const head = output[0]!;
      const written = Math.max(stream.write(head), 0);
      queued -= written;
      if (written > 0) progressAt = Date.now();
      if (written < head.length) {
        output[0] = head.subarray(written);
        return watchStall();
      }
      output.shift();
    }
    if (closing && !peer.dead) {
      stream.end();
      return gone();
    }
    pump();
  }

  /** Lets paced replays send more. Not nested: the running pump keeps going on its own. */
  function pump() {
    if (pumping || peer.dead || closing || queued >= LOW_WATER || !peer.pumps.size) return;
    pumping = true;
    try {
      for (const pump of [...peer.pumps.values()]) pump.more();
    } finally {
      pumping = false;
    }
  }

  function watchStall() {
    if (stallTimer || peer.dead) return;
    stallTimer = setTimeout(() => {
      stallTimer = undefined;
      if (peer.dead || !output.length) return;
      if (Date.now() - progressAt >= stallMs) return peer.drop(`took none of ${queued} queued bytes in ${stallMs} ms`);
      watchStall();
    }, Math.max(stallMs - (Date.now() - progressAt), 10));
    (stallTimer as { unref?(): void }).unref?.();
  }

  function gone(why?: string) {
    if (peer.dead) return;
    peer.dead = true;
    clearTimeout(stallTimer);
    stopFeeds(peer);
    events.gone(peer, why);
  }

  const peer: StreamPeer = {
    ...who,
    greeted: false,
    dead: false,
    attached: new Map(),
    pumps: new Map(),
    backlog: () => queued,
    send(message) {
      if (peer.dead || closing) return;
      const bytes = Buffer.from(JSON.stringify(message) + "\n");
      if (!output.length) progressAt = Date.now();
      output.push(bytes);
      queued += bytes.length;
      // A reply is bounded by what the client asked for, a picture by `read_image` say, and waits
      // its turn. Only pushes count against the cap.
      if (queued > MAX_BUFFERED && message.type !== "reply") return peer.drop(`fell ${queued} bytes behind`);
      if (output.length === 1) flush();
    },
    close() {
      closing = true;
      flush();
    },
    drop(why) {
      if (peer.dead) return;
      gone(why);
      stream.terminate();
    },
    receive(chunk) {
      // Pieces of the unfinished line are kept as they came and joined once, at its newline.
      let rest = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
      let nl: number;
      const early = () => !peer.greeted || (!peer.local && !peer.device);
      while (!peer.dead && (nl = rest.indexOf(10)) !== -1) {
        // Before its hello, and on the channel until its device is let in, a peer has nothing long to say.
        if (held + nl > EARLY_LINE && early()) return peer.drop(`sent ${held + nl} bytes before it was let in`);
        const tooBig = skipping || held + nl > MAX_LINE;
        const line = tooBig ? "" : (held ? Buffer.concat([...pieces, rest.subarray(0, nl)]) : rest.subarray(0, nl)).toString("utf8");
        rest = rest.subarray(nl + 1);
        pieces = [];
        held = 0;
        if (tooBig) {
          if (!skipping) tooLarge();
          skipping = false;
          continue;
        }
        events.line(peer, line);
      }
      if (peer.dead || !rest.length) return;
      if (!skipping) {
        pieces.push(Buffer.from(rest));
        held += rest.length;
      }
      if (held > EARLY_LINE && early()) return peer.drop(`sent ${held} bytes before it was let in`);
      if (held > MAX_LINE) {
        tooLarge();
        skipping = true;
        pieces = [];
        held = 0;
      }
    },
    drain: flush,
  };

  function tooLarge() {
    peer.send({ type: "error", code: "too_large", message: `a message may be at most ${MAX_LINE} bytes: send fewer or smaller images` });
  }

  return peer;
}
