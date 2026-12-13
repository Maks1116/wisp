import type { Connection } from "../client/connection.ts";
import type { CoreMessage, WorkTool } from "../protocol.ts";
import { runTool } from "./tools.ts";

type Work = Extract<CoreMessage, { type: "work" }>;

/** The name the worker gives the platform: node's own, `linux`, `darwin`, `win32`. */
export const OS = process.platform;

/**
 * Offers this machine as a worker over `conn`, then runs each `work` the core sends inside `root`
 * and answers it, until the connection closes. Resolves with the reason it closed. Rejects when
 * the core refuses the offer.
 */
export async function serveWorker(conn: Connection, opts: { name: string; root: string; note?(line: string): void }): Promise<string | undefined> {
  await conn.request({ type: "offer_worker", name: opts.name, os: OS, root: opts.root });
  opts.note?.(`offered ${opts.root} as worker ${opts.name}`);
  void (async () => {
    // `work` is not one of the client's status types: it arrives there as any other push does.
    for await (const pushed of conn.status) {
      const m = pushed as unknown as CoreMessage;
      if (m.type === "work") void answer(conn, opts, m);
    }
  })();
  return conn.closed;
}

async function answer(conn: Connection, opts: { root: string; note?(line: string): void }, m: Work) {
  const input = m.input && typeof m.input === "object" ? m.input : {};
  opts.note?.(`${m.tool} ${describe(m.tool, input)}`);
  const result = await runTool(opts.root, m.cwd, m.tool, input);
  try {
    await conn.request({ type: "work_done", call: m.call, ok: result.ok, text: result.text });
  } catch (error) {
    // Too late, or the link went: the core already failed the call.
    opts.note?.(`answer not taken: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function describe(tool: WorkTool, input: Record<string, unknown>): string {
  const main = tool === "run" ? input.command : (input.file_path ?? input.pattern);
  return String(main ?? "").split("\n")[0]!.slice(0, 120);
}
