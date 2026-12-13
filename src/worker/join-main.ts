import { joinCommand } from "./join.ts";

/** `wisp join` on a terminal: ctrl+c stops the worker and the process. */
export async function joinMain(argv: string[]): Promise<number> {
  const stop = new AbortController();
  process.once("SIGINT", () => {
    process.stdout.write("stopping: the core no longer reaches this folder\n");
    stop.abort();
  });
  return joinCommand(argv, { out: (l) => process.stdout.write(`${l}\n`), err: (l) => process.stderr.write(`${l}\n`), signal: stop.signal });
}
