import { closeSync, mkdirSync, openSync } from "node:fs";
import { join } from "node:path";
import { MAX_LINE } from "../protocol.ts";
import { buildId } from "../build.ts";
import { connectOver, CoreError, type Connection, type Dial } from "./lines.ts";

export * from "./lines.ts";

/** Connects to a core: a path is its Unix socket, otherwise the given transport. */
export function connect(to: string | Dial, client = "wisp", welcomeMs?: number): Promise<Connection> {
  return connectOver(typeof to === "string" ? unixSocket(to) : to, client, buildId(), welcomeMs);
}

/** Whole lines over the core's Unix socket, written in order however slowly the socket drains. */
export function unixSocket(path: string): Dial {
  return async (on) => {
    const decoder = new TextDecoder();
    const output: Buffer[] = [];
    let input = "";
    const flush = () => {
      while (output.length) {
        const head = output[0]!;
        const written = Math.max(socket.write(head), 0);
        if (written < head.length) return void (output[0] = head.subarray(written));
        output.shift();
      }
    };
    const socket = await Bun.connect({
      unix: path,
      socket: {
        data(_, chunk) {
          input += decoder.decode(chunk, { stream: true });
          let nl: number;
          while ((nl = input.indexOf("\n")) !== -1) {
            const line = input.slice(0, nl);
            input = input.slice(nl + 1);
            on.line(line);
          }
          if (input.length > MAX_LINE) socket.end();
        },
        drain: flush,
        close: () => on.closed(),
        error: (_socket, error) => on.closed(error.message),
      },
    });
    return {
      send(line) {
        output.push(Buffer.from(line + "\n"));
        if (output.length === 1) flush();
      },
      close: () => socket.end(),
    };
  };
}

/** Connects, or starts a core in the background (stderr to `<data>/core.log`) and waits for it. */
export async function connectOrStart(path: string, data: string, command: string[], client = "wisp"): Promise<Connection> {
  try {
    return await connect(path, client);
  } catch (error) {
    if (error instanceof CoreError) throw error;
  }
  mkdirSync(data, { recursive: true, mode: 0o700 });
  const log = openSync(join(data, "core.log"), "a", 0o600);
  Bun.spawn(command, { stdio: ["ignore", "ignore", log], detached: true, env: { ...process.env } }).unref();
  closeSync(log);
  for (let waited = 0; ; waited += 50) {
    await Bun.sleep(50);
    try {
      return await connect(path, client);
    } catch (error) {
      if (error instanceof CoreError || waited > 10_000)
        throw new Error(`the core did not start (see ${join(data, "core.log")})`, { cause: error });
    }
  }
}

