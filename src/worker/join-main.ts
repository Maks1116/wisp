import { joinCommand } from "./join.ts";

export async function joinMain(argv: string[]): Promise<number> {
  const stop = new AbortController();
  process.once("SIGINT", () => {
    process.stdout.write("stopping: this folder is no longer shared\n");
    stop.abort();
  });
  return joinCommand(argv, {
    out: (l) => process.stdout.write(`${l}\n`),
    err: (l) => process.stderr.write(`${l}\n`),
    signal: stop.signal,
  });
}
