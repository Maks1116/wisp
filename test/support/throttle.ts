import type { Socket } from "bun";

/**
 * A TCP relay in front of `target` that passes bytes from the server to the client at
 * `bytesPerTick` every 5 ms, and stops reading from the server while it holds more than it may
 * pass on. So the server sees a slow reader, as over a poor link. `rate(0)` stops it entirely.
 */
export async function throttle(target: { hostname: string; port: number }, bytesPerTick: number) {
  let perTick = bytesPerTick;
  const timers = new Set<ReturnType<typeof setInterval>>();
  const pairs = new Set<{ client: Socket<unknown>; upstream?: Socket<unknown> }>();
  const listener = Bun.listen<{ upstream?: Socket<unknown>; held: Uint8Array[]; early: Uint8Array[]; flushUp?: () => void }>({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      async open(client) {
        client.data = { held: [], early: [] };
        const pair: { client: Socket<unknown>; upstream?: Socket<unknown> } = { client: client as Socket<unknown> };
        pairs.add(pair);
        const upstream = await Bun.connect({
          hostname: target.hostname,
          port: target.port,
          socket: {
            data(up, chunk) {
              client.data.held.push(new Uint8Array(chunk));
              if (held() > 4 * perTick + 65536) up.pause();
            },
            drain: () => flushUp(),
            close: () => void client.end(),
            error: () => void client.end(),
          },
        });
        pair.upstream = upstream as Socket<unknown>;
        client.data.upstream = upstream as Socket<unknown>;
        // Client to server goes at full speed, but whole: what the server cannot take yet waits.
        const flushUp = () => {
          const up = client.data.early;
          while (up.length) {
            const written = Math.max(upstream.write(up[0]!), 0);
            if (written < up[0]!.length) {
              up[0] = up[0]!.subarray(written);
              return client.pause();
            }
            up.shift();
          }
          client.resume();
        };
        client.data.flushUp = flushUp;
        flushUp();
        const held = () => client.data.held.reduce((n, b) => n + b.length, 0);
        const timer = setInterval(() => {
          let budget = perTick;
          while (budget > 0 && client.data.held.length) {
            const head = client.data.held[0]!;
            const part = head.subarray(0, budget);
            const written = Math.max(client.write(part), 0);
            budget -= written;
            if (written < head.length) {
              client.data.held[0] = head.subarray(written);
              if (written < part.length) break;
            } else client.data.held.shift();
          }
          if (held() <= 4 * perTick + 65536 && perTick > 0) upstream.resume();
        }, 5);
        timers.add(timer);
      },
      data(client, chunk) {
        client.data.early.push(new Uint8Array(chunk));
        if (client.data.early.length === 1) client.data.flushUp?.();
      },
      close(client) {
        client.data.upstream?.end();
      },
    },
  });
  return {
    url: `ws://127.0.0.1:${listener.port}/`,
    rate(bytes: number) {
      perTick = bytes;
    },
    stop() {
      for (const t of timers) clearInterval(t);
      for (const p of pairs) {
        p.upstream?.end();
        p.client.end();
      }
      listener.stop(true);
    },
  };
}
