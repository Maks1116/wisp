import { Handshake, generateKeyPair, type CipherState } from "../../src/wire/noise.ts";

const EMPTY = new Uint8Array(0);

/**
 * Something that answers at an address with a sound handshake and then says what the test wants,
 * line by line, once the device's hello arrived: an impostor, or a broken core.
 */
export function answerer(lines: string[]) {
  const keyPair = generateKeyPair();
  type Conn = { hs: Handshake; send?: CipherState; receive?: CipherState };
  const server = Bun.serve<Conn>({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request, srv) => (srv.upgrade(request, { data: { hs: new Handshake("responder", keyPair) } }) ? undefined : new Response("no", { status: 400 })),
    websocket: {
      message(ws, data) {
        const frame = new Uint8Array(data as Buffer);
        const c = ws.data;
        if (!c.receive) {
          c.hs.read(frame);
          if (c.hs.writes) return void ws.send(c.hs.write());
          const pair = c.hs.split();
          c.send = pair.send;
          c.receive = pair.receive;
          return;
        }
        c.receive.decrypt(EMPTY, frame);
        for (const line of lines.splice(0)) ws.send(c.send!.encrypt(EMPTY, new TextEncoder().encode(line + "\n")));
      },
    },
  });
  return { url: `ws://127.0.0.1:${server.port}/`, address: `127.0.0.1:${server.port}`, stop: () => server.stop(true) };
}
