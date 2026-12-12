import type { Socket } from "bun";

/** A TCP relay to `port` on loopback whose connections a test can cut, as a dropped network would. */
export async function tcpProxy(port: number) {
  const pairs = new Set<{ down: Socket<{ up?: Socket; held: Uint8Array[] }>; up?: Socket }>();
  const server = Bun.listen<{ up?: Socket; held: Uint8Array[] }>({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      open(down) {
        down.data = { held: [] };
        const pair: { down: typeof down; up?: Socket } = { down };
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
            data: (_, chunk) => void down.write(chunk),
            close: () => void down.end(),
            error: () => void down.end(),
          },
        });
      },
      data(down, chunk) {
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
    /** Cuts every connection through the relay at once. */
    cut() {
      for (const p of pairs) {
        p.down.terminate();
        p.up?.terminate();
      }
      pairs.clear();
    },
    stop: () => server.stop(true),
  };
}
