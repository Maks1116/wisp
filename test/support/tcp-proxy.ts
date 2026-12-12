import type { Socket } from "bun";

/** A TCP relay to `port` on loopback whose connections a test can cut, as a dropped network would. */
export async function tcpProxy(port: number) {
  let accepted = 0;
  const pairs = new Set<{ down: Socket<{ up?: Socket; held: Uint8Array[] }>; up?: Socket; frozen?: boolean }>();
  const server = Bun.listen<{ up?: Socket; held: Uint8Array[] }>({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      open(down) {
        accepted++;
        down.data = { held: [] };
        const pair: { down: typeof down; up?: Socket; frozen?: boolean } = { down };
        pairs.add(pair);
        void Bun.connect({
          hostname: "127.0.0.1",
          port,
          socket: {
            open(up) {
              pair.up = up;
              down.data.up = up;
              for (const chunk of down.data.held.splice(0)) up.write(chunk);
            },
            data: (_, chunk) => void (pair.frozen || down.write(chunk)),
            close: () => void down.end(),
            error: () => void down.end(),
          },
        });
      },
      data(down, chunk) {
        if ([...pairs].find((p) => p.down === down)?.frozen) return;
        if (down.data.up) down.data.up.write(chunk);
        else down.data.held.push(new Uint8Array(chunk));
      },
      close(down) {
        down.data.up?.end();
      },
    },
  });
  return {
    port: server.port,
    /** Connections taken so far, cut or not. */
    accepted: () => accepted,
    /** Cuts every connection through the relay at once. */
    cut() {
      for (const p of pairs) {
        p.down.terminate();
        p.up?.terminate();
      }
      pairs.clear();
    },
    /** Every open connection goes silent without closing, as one does when a phone sleeps or changes network. */
    freeze() {
      for (const p of pairs) p.frozen = true;
    },
    stop: () => server.stop(true),
  };
}
