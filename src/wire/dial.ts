// Shared by the core's clients, browser included: dials a core over its encrypted channel.
import { PROTOCOL, type Hello } from "../protocol.ts";
import { equalBytes, toHex } from "./bytes.ts";
import { Handshake, MAX_MESSAGE, MAX_PAYLOAD, NoiseError, type KeyPair } from "./noise.ts";
import { decodeTicket, pairingCode } from "./pairing.ts";

export type DialOptions = {
  /** `ws://host:port/`. Taken from the ticket when left out. */
  url?: string;
  /** This device's static key pair, kept by the client between runs. */
  keyPair: KeyPair;
  /** The core's public key pinned at pairing. A core with another key is refused. */
  coreKey?: Uint8Array;
  /** A `wisp1:` ticket: pins the core's key it holds and pairs at once. */
  ticket?: string;
  /** What the hello says: the client program, and the name this device gives itself when it pairs. */
  client: string;
  name?: string;
  handshakeMs?: number;
};

/** An open channel: whole JSON lines each way, the core's key to pin, and the code both sides show. */
export type Dialled = {
  coreKey: Uint8Array;
  code: string;
  send(line: string): void;
  lines: AsyncIterable<string>;
  close(): void;
  /** Resolves with the reason once the channel closed. */
  closed: Promise<string>;
};

export class DialError extends Error {}

const EMPTY = new Uint8Array(0);

/**
 * Opens a WebSocket, runs the Noise XX handshake as initiator, checks the core's key against the
 * pinned one (or the ticket's), then sends the hello. The caller reads `welcome` or `pending`.
 */
export function dial(options: DialOptions): Promise<Dialled> {
  const ticket = options.ticket === undefined ? undefined : decodeTicket(options.ticket);
  if (options.ticket !== undefined && !ticket) return Promise.reject(new DialError("this is not a wisp ticket"));
  const pinned = ticket?.coreKey ?? options.coreKey;
  const url = options.url ?? ticket?.addresses.find((a) => a.startsWith("ws://") || a.startsWith("wss://"));
  if (!url) return Promise.reject(new DialError("no address to dial"));
  const hs = new Handshake("initiator", options.keyPair);
  const ws = new WebSocket(url);
  ws.binaryType = "arraybuffer";

  const queue: string[] = [];
  let wake: (() => void) | undefined;
  let ended = false;
  let reason = "closed";
  let onClosed!: (why: string) => void;
  const closed = new Promise<string>((done) => (onClosed = done));
  let input = "";
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();

  return new Promise<Dialled>((resolve, reject) => {
    let opened: Dialled | undefined;
    let send: ((bytes: Uint8Array) => void) | undefined;
    let receive: ((frame: Uint8Array) => Uint8Array) | undefined;
    const fail = (why: string) => {
      reason = why;
      if (!opened) reject(new DialError(why));
      ws.close();
    };
    const timer = setTimeout(() => fail("the handshake took too long"), options.handshakeMs ?? 10_000);

    ws.onopen = () => ws.send(hs.write());
    ws.onmessage = (event) => {
      if (typeof event.data === "string") return fail("the core sent text where it must send binary");
      const frame = new Uint8Array(event.data as ArrayBuffer);
      try {
        if (!opened) {
          hs.read(frame);
          if (pinned && !equalBytes(pinned, hs.remoteStatic!)) return fail(`the core's key is not the one pinned: ${toHex(hs.remoteStatic!)}`);
          ws.send(hs.write());
          clearTimeout(timer);
          const pair = hs.split();
          send = (bytes) => {
            for (let at = 0; at < bytes.length; at += MAX_PAYLOAD) ws.send(pair.send.encrypt(EMPTY, bytes.subarray(at, at + MAX_PAYLOAD)));
          };
          receive = (f) => pair.receive.decrypt(EMPTY, f);
          opened = {
            coreKey: hs.remoteStatic!,
            code: pairingCode(hs.hash),
            send: (line) => send!(encoder.encode(line.endsWith("\n") ? line : line + "\n")),
            lines: lines(),
            close: () => ws.close(1000),
            closed,
          };
          const hello: Hello = { type: "hello", protocol: PROTOCOL, client: options.client };
          if (options.name !== undefined || ticket)
            hello.pair = { name: options.name ?? "", ...(ticket ? { ticket: { id: toHex(ticket.id), secret: toHex(ticket.secret) } } : {}) };
          opened.send(JSON.stringify(hello));
          return resolve(opened);
        }
        if (frame.length > MAX_MESSAGE) return fail("a frame over 65535 bytes");
        input += decoder.decode(receive!(frame), { stream: true });
        let nl: number;
        while ((nl = input.indexOf("\n")) !== -1) {
          queue.push(input.slice(0, nl));
          input = input.slice(nl + 1);
        }
        wake?.();
      } catch (error) {
        fail(error instanceof NoiseError ? error.message : String(error));
      }
    };
    ws.onclose = (event) => {
      clearTimeout(timer);
      if (reason === "closed" && event.reason) reason = event.reason;
      if (!opened) reject(new DialError(reason === "closed" ? "the core closed the connection" : reason));
      ended = true;
      wake?.();
      onClosed(reason);
    };
    ws.onerror = () => fail("the connection failed");
  });

  async function* lines(): AsyncGenerator<string> {
    while (true) {
      if (queue.length) {
        yield queue.shift()!;
        continue;
      }
      if (ended) return;
      await new Promise<void>((r) => (wake = r));
      wake = undefined;
    }
  }
}
