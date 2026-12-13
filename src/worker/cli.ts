import { statSync } from "node:fs";
import { hostname } from "node:os";
import { channel } from "../client/channel.ts";
import { connectOver } from "../client/connection.ts";
import { knownCores } from "../client/cores.ts";
import { clientFolder, deviceKey } from "../client/identity.ts";
import { realRoot } from "./paths.ts";
import { serveWorker } from "./serve.ts";

export const WORKER_USAGE = "usage: wisp worker --core NAME --dir PATH [--name LABEL]";

/**
 * `wisp worker`: offers a folder of this machine to a paired core, whose sessions then run their
 * tools here. Uses this device's pairing, as `wisp ui --core` does. Ends when the link drops.
 */
export async function workerCommand(argv: string[]): Promise<number> {
  const flags: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (!["--core", "--dir", "--name"].includes(arg) || i + 1 >= argv.length) return usage(`wisp worker: unexpected ${arg}`);
    flags[arg] = argv[++i]!;
  }
  if (!flags["--core"] || !flags["--dir"]) return usage("wisp worker: --core and --dir are needed");
  let root: string;
  try {
    root = realRoot(flags["--dir"]);
    if (!statSync(root).isDirectory()) throw new Error();
  } catch {
    return usage(`wisp worker: ${flags["--dir"]} is not a folder`);
  }
  const folder = clientFolder();
  const core = knownCores(folder).find((c) => c.name === flags["--core"]);
  if (!core) return usage(`wisp worker: no paired core named ${flags["--core"]}: wisp cores lists them`);
  const note = (line: string) => process.stderr.write(`${new Date().toISOString()} ${line}\n`);
  try {
    const conn = await connectOver(channel(core, deviceKey(folder), "wisp worker"), "wisp worker");
    const why = await serveWorker(conn, { name: flags["--name"] ?? hostname(), root, note });
    note(`the link to ${core.name} closed${why ? `: ${why}` : ""}`);
    return 1;
  } catch (error) {
    note(`wisp worker: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
}

function usage(message: string): number {
  process.stderr.write(`${message}\n${WORKER_USAGE}\n`);
  return 2;
}
