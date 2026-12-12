import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { relayKey } from "../../src/relay/key.ts";
import { startRelay, type RelayOptions } from "../../src/relay/server.ts";
import { Handshake, generateKeyPair, type KeyPair } from "../../src/wire/noise.ts";
import { CONTROL_PATH, DATA_PATH, RELAY_PROLOGUE, type DeviceNotice, type RelayNotice } from "../../src/wire/relay.ts";

/** A relay on a free loopback port with a fresh key, its log kept, and every forwarded frame seen by `frames`. */
export function relay(extra: Partial<RelayOptions> = {}, dir = mkdtempSync(join(tmpdir(), "wisp-relay-"))) {
  const notes: string[] = [];
  const frames: Uint8Array[] = [];
  const r = startRelay({ hostname: "127.0.0.1", port: 0, key: relayKey(dir), note: (line) => notes.push(line), tap: (f) => frames.push(f), ...extra });
  return { ...r, notes, frames, dir };
}

/** Opens a WebSocket and waits for it to open, or for its close when the server refuses it. */
export function socket(url: string, headers?: Record<string, string>): Promise<{ ws: WebSocket; closed: Promise<{ code: number; reason: string }>; frames: Uint8Array[] }> {
  const ws = headers ? new WebSocket(url, { headers } as unknown as string[]) : new WebSocket(url);
  ws.binaryType = "arraybuffer";
  const frames: Uint8Array[] = [];
  ws.onmessage = (e) => frames.push(new Uint8Array(e.data as ArrayBuffer));
  const closed = new Promise<{ code: number; reason: string }>((done) => (ws.onclose = (e) => done({ code: e.code, reason: e.reason })));
  return new Promise((resolve) => {
    ws.onopen = () => resolve({ ws, closed, frames });
    void closed.then(() => resolve({ ws, closed, frames }));
  });
}

/**
 * A core's control connection played by hand: the handshake (under another prologue when asked),
 * then the notices the relay sends. It never picks a device up unless the test does.
 */
export async function rawCore(base: string, keyPair: KeyPair = generateKeyPair(), prologue = RELAY_PROLOGUE) {
  const { ws, closed, frames } = await socket(base + CONTROL_PATH);
  const hs = new Handshake("initiator", keyPair, { prologue });
  ws.send(hs.write());
  const next = async () => {
    const end = Date.now() + 3000;
    while (!frames.length) {
      if (Date.now() > end || ws.readyState !== 1) throw new Error("no frame from the relay");
      await Bun.sleep(5);
    }
    return frames.shift()!;
  };
  hs.read(await next());
  ws.send(hs.write());
  const { receive } = hs.split();
  return {
    ws,
    closed,
    keyPair,
    /** The next message from the relay, pings included. */
    message: async (): Promise<RelayNotice> => JSON.parse(new TextDecoder().decode(receive.decrypt(new Uint8Array(0), await next()))),
    /** The next device notice, pings skipped. */
    async notice(): Promise<DeviceNotice> {
      while (true) {
        const m = JSON.parse(new TextDecoder().decode(receive.decrypt(new Uint8Array(0), await next()))) as RelayNotice;
        if (m.type === "device") return m;
      }
    },
    pickUp: (id: string) => socket(base + DATA_PATH + id),
  };
}
