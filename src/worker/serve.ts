import { KeyMismatch } from "../client/channel.ts";
import { CoreError, Unpaired, type Connection } from "../client/connection.ts";
import { dialFailure, knownFailure, retryAfter } from "../client/failures.ts";
import type { CoreMessage, WorkTool } from "../protocol.ts";
import { hostname } from "node:os";
import { runTool, shellName } from "./tools.ts";

type Work = Extract<CoreMessage, { type: "work" }>;
/** `name`: the worker's name, this device's name at the core when left out. */
type Opts = { name?: string; root: string; note?(line: string): void };

/** The name the worker gives the platform: node's own, `linux`, `darwin`, `win32`. */
export const OS = process.platform;

/** The core refused this worker: dialling again would not help. */
export class Refused extends Error {}

/**
 * Offers this machine as a worker over `conn`, then runs each `work` the core sends inside `root`
 * and answers it, until the connection closes. Resolves with the reason it closed. Throws
 * `Refused` when the core turns the offer down.
 */
export async function serveWorker(conn: Connection, opts: Opts, offered?: (name: string) => void): Promise<string | undefined> {
  const name = opts.name ?? conn.welcome.device?.name ?? hostname();
  try {
    await conn.request({ type: "offer_worker", name, os: OS, root: opts.root, shell: shellName() });
  } catch (error) {
    conn.close();
    if (error instanceof CoreError) throw new Refused(`the core refused the offer: ${error.message}`);
    throw error;
  }
  offered?.(name);
  let replaced: string | undefined;
  void (async () => {
    // `work` is not one of the client's status types: it arrives there as any other push does.
    for await (const pushed of conn.status) {
      const m = pushed as unknown as CoreMessage;
      if (m.type === "work") void answer(conn, opts, m);
      if (m.type === "worker_replaced") {
        replaced = m.message;
        conn.close();
      }
    }
  })();
  const why = await conn.closed;
  if (replaced) throw new Refused(replaced);
  return why;
}

async function answer(conn: Connection, opts: Opts, m: Work) {
  const input = m.input && typeof m.input === "object" ? m.input : {};
  opts.note?.(`${m.tool} ${describe(m.tool, input)}`);
  const result = await runTool(opts.root, m.cwd, m.tool, input);
  try {
    await conn.request({ type: "work_done", call: m.call, ...result });
  } catch (error) {
    // Too late, or the link went: the core already failed the call.
    opts.note?.(`answer not taken: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function describe(tool: WorkTool, input: Record<string, unknown>): string {
  const main = tool === "run" ? input.command : (input.file_path ?? input.pattern);
  return String(main ?? "").split("\n")[0]!.slice(0, 120);
}

/**
 * Serves for as long as it may: dials, offers, serves, and on a dropped link dials again with
 * backoff, saying so in one line each time. Returns why only when the core does not know this
 * device (revoked), its key is not the one pinned, the core refused the offer, or `stop` fired.
 */
export async function keepServing(dial: () => Promise<Connection>, opts: Opts & { core: string; sleep?(ms: number): Promise<void>; stop?: AbortSignal; offered?(name: string): void }): Promise<string> {
  const note = opts.note ?? (() => {});
  const sleep = opts.sleep ?? ((ms: number) => Bun.sleep(ms));
  for (let attempt = 0; !opts.stop?.aborted; attempt++) {
    let why: string | undefined;
    try {
      const conn = await dial();
      opts.stop?.addEventListener("abort", () => conn.close(), { once: true });
      const closed = await serveWorker(conn, opts, (name) => {
        attempt = 0;
        note(`connected to ${opts.core}: ${opts.root} is offered as worker ${name}`);
        opts.offered?.(name);
      });
      why = knownFailure(closed)?.text ?? closed ?? "the link closed";
    } catch (error) {
      if (error instanceof Unpaired) return `${opts.core} does not know this device any more: ${error.message}`;
      if (error instanceof KeyMismatch || error instanceof Refused) return error.message;
      why = dialFailure(error instanceof Error ? error.message : String(error)).text;
    }
    if (opts.stop?.aborted) break;
    const wait = retryAfter(dialFailure(why), Math.min(30_000, 1000 * 2 ** Math.min(attempt, 5)));
    note(`link to ${opts.core} lost (${why}): trying again in ${Math.round(wait / 1000)} s`);
    await sleep(wait);
  }
  return "stopped";
}
