import type { CoreMessage, Event, RequestBody, Result } from "../../src/protocol.ts";
import { dial, type DialOptions, type Dialled } from "../../src/wire/dial.ts";
import { generateKeyPair, Handshake, type KeyPair } from "../../src/wire/noise.ts";

/** A device's side of the channel for tests: every message kept, requests matched to replies. */
export type Device = Dialled & {
  keyPair: KeyPair;
  seen: CoreMessage[];
  events(): Event[];
  request(body: RequestBody): Promise<Result>;
  next(check: (m: CoreMessage) => boolean, ms?: number): Promise<CoreMessage>;
};

export async function device(options: Partial<DialOptions> & { url?: string }, keyPair = generateKeyPair()): Promise<Device> {
  const d = await dial({ client: "test-device", keyPair, ...options });
  const seen: CoreMessage[] = [];
  const waiting = new Map<number, { resolve(r: Result): void; reject(e: Error & { code?: string }): void }>();
  let id = 1;
  const watchers: { check(m: CoreMessage): boolean; done(m: CoreMessage): void }[] = [];
  void (async () => {
    for await (const line of d.lines) {
      const m = JSON.parse(line) as CoreMessage;
      seen.push(m);
      if (m.type === "reply") waiting.get(m.id)?.resolve(m.result);
      if (m.type === "error" && m.id !== undefined) waiting.get(m.id)?.reject(Object.assign(new Error(m.message), { code: m.code }));
      for (const w of [...watchers]) if (w.check(m)) watchers.splice(watchers.indexOf(w), 1) && w.done(m);
    }
  })();
  return Object.assign(d, {
    keyPair,
    seen,
    events: () => seen.flatMap((m) => (m.type === "event" ? [m.event] : [])),
    request(body: RequestBody) {
      const n = id++;
      return new Promise<Result>((resolve, reject) => {
        waiting.set(n, { resolve, reject });
        d.send(JSON.stringify({ id: n, ...body }));
      });
    },
    next(check: (m: CoreMessage) => boolean, ms = 3000) {
      const found = seen.find(check);
      if (found) return Promise.resolve(found);
      return new Promise<CoreMessage>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("timed out waiting for a message")), ms);
        watchers.push({ check, done: (m) => (clearTimeout(timer), resolve(m)) });
      });
    },
  });
}

/** A bare WebSocket that runs the handshake by hand, to send frames a real client never would. */
export async function rawChannel(url: string, keyPair = generateKeyPair()) {
  const ws = new WebSocket(url);
  ws.binaryType = "arraybuffer";
  const frames: Uint8Array[] = [];
  let closed!: (why: { code: number; reason: string }) => void;
  const done = new Promise<{ code: number; reason: string }>((r) => (closed = r));
  let wake: (() => void) | undefined;
  ws.onmessage = (e) => {
    frames.push(new Uint8Array(e.data as ArrayBuffer));
    wake?.();
  };
  ws.onclose = (e) => closed({ code: e.code, reason: e.reason });
  await new Promise<void>((r, j) => {
    ws.onopen = () => r();
    ws.onerror = () => j(new Error("could not connect"));
  });
  const nextFrame = async () => {
    while (!frames.length) await new Promise<void>((r) => (wake = r));
    return frames.shift()!;
  };
  return {
    ws,
    done,
    nextFrame,
    async handshake() {
      const hs = new Handshake("initiator", keyPair);
      ws.send(hs.write());
      hs.read(await nextFrame());
      ws.send(hs.write());
      return hs.split();
    },
  };
}
