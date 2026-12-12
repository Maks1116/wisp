import { MAX_LINE, type Actor, type CoreMessage, type SessionId } from "../protocol.ts";
import type { Subscriber } from "./session.ts";

/** Bytes queued for one client past which it is dropped rather than buffered further. */
export const MAX_BUFFERED = 4 * MAX_LINE;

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
  send(message: CoreMessage): void;
  /** Sends what is queued, then closes. */
  close(): void;
  /** Closes at once, for a client that broke the rules or was revoked. */
  drop(why: string): void;
};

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
): StreamPeer {
  let input = Buffer.alloc(0);
  let skipping = false;
  const output: Buffer[] = [];
  let queued = 0;
  let closing = false;

  function flush() {
    while (output.length && !peer.dead) {
      const head = output[0]!;
      const written = Math.max(stream.write(head), 0);
      queued -= written;
      if (written < head.length) {
        output[0] = head.subarray(written);
        return;
      }
      output.shift();
    }
    if (closing && !peer.dead) {
      stream.end();
      gone();
    }
  }

  function gone(why?: string) {
    if (peer.dead) return;
    peer.dead = true;
    events.gone(peer, why);
  }

  const peer: StreamPeer = {
    ...who,
    greeted: false,
    dead: false,
    attached: new Map(),
    send(message) {
      if (peer.dead || closing) return;
      const bytes = Buffer.from(JSON.stringify(message) + "\n");
      output.push(bytes);
      queued += bytes.length;
      if (queued > MAX_BUFFERED) return peer.drop(`fell ${queued} bytes behind`);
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
      input = input.length ? Buffer.concat([input, chunk]) : Buffer.from(chunk);
      let nl: number;
      while (!peer.dead && (nl = input.indexOf(10)) !== -1) {
        const line = input.subarray(0, nl).toString("utf8");
        input = input.subarray(nl + 1);
        if (skipping) {
          skipping = false;
          continue;
        }
        if (nl > MAX_LINE) {
          tooLarge();
          continue;
        }
        events.line(peer, line);
      }
      if (input.length > MAX_LINE) {
        if (!skipping) tooLarge();
        skipping = true;
        input = Buffer.alloc(0);
      }
    },
    drain: flush,
  };

  function tooLarge() {
    peer.send({ type: "error", code: "too_large", message: `a message may be at most ${MAX_LINE} bytes: send fewer or smaller images` });
  }

  return peer;
}
