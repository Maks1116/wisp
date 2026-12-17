import { statSync } from "node:fs";
import { hostname } from "node:os";
import { channel } from "../client/channel.ts";
import { connectOver } from "../client/connection.ts";
import { knownCores } from "../client/cores.ts";
import { clientFolder, deviceKey } from "../client/identity.ts";
import type { KeyPair } from "../wire/noise.ts";
import { lentWith, withMcp } from "./join.ts";
import { Lent } from "./lent.ts";
import { hubHere } from "./mcp.ts";
import { realRoot } from "./paths.ts";
import { keepServing } from "./serve.ts";

export const WORKER_USAGE =
  "usage: wisp worker --core NAME --dir PATH [--add-dir PATH]... [--name LABEL] [--accept-files COMPUTER]...";

/** `wisp worker`: offers a folder of this machine to a paired core, whose sessions then run their tools here. */
export async function workerCommand(argv: string[]): Promise<number> {
  const flags: Record<string, string> = {};
  const acceptFrom: string[] = [];
  const addDirs: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--add-dir" && i + 1 < argv.length) {
      addDirs.push(argv[++i]!);
      continue;
    }
    if (arg === "--accept-files" && i + 1 < argv.length) {
      i++;
      acceptFrom.push(
        ...argv[i]!.split(",")
          .map((n) => n.trim())
          .filter(Boolean),
      );
      continue;
    }
    if (!["--core", "--dir", "--name"].includes(arg) || i + 1 >= argv.length) {
      return usage(`wisp worker: unexpected ${arg}`);
    }
    i++;
    flags[arg] = argv[i]!;
  }
  if (!flags["--core"] || !flags["--dir"]) return usage("wisp worker: --core and --dir are needed");
  let root: string;
  try {
    root = realRoot(flags["--dir"]);
    if (!statSync(root).isDirectory()) throw new Error();
  } catch {
    return usage(`wisp worker: ${flags["--dir"]} is not a folder`);
  }
  let lent: ReturnType<typeof lentWith>;
  try {
    lent = lentWith(root, addDirs, process.cwd());
  } catch (error) {
    return usage(`wisp worker: ${(error as Error).message}`);
  }
  const folder = clientFolder();
  const core = knownCores(folder).find((c) => c.name === flags["--core"]);
  if (!core) return usage(`wisp worker: no paired computer named ${flags["--core"]}: wisp cores lists them`);
  const note = (line: string) => process.stderr.write(`${new Date().toISOString()} ${line}\n`);
  let keys: KeyPair;
  try {
    keys = deviceKey(folder);
  } catch (error) {
    return usage(`wisp worker: ${error instanceof Error ? error.message : String(error)}`);
  }
  const stop = new AbortController();
  process.once("SIGINT", () => {
    note("stopping: this folder will no longer be shared");
    stop.abort();
  });
  const dial = () => connectOver(channel(core, keys, "wisp worker"), "wisp worker");
  const folders = lent ?? new Lent(root);
  const mcp = hubHere(folders, note);
  const why = await withMcp(mcp, true, () =>
    keepServing(dial, {
      core: core.name,
      name: flags["--name"] ?? hostname(),
      root,
      lent: folders,
      mcp,
      note,
      stop: stop.signal,
      files: {
        acceptFrom,
        progress(p) {
          if (p.state === "done") note(`${p.from} sent ${p.name}: ${p.text ?? ""}`);
          if (p.state === "failed") note(`${p.name} from ${p.from} did not arrive: ${p.text ?? ""}`);
        },
      },
    }),
  );
  if (stop.signal.aborted) return 0;
  note(`wisp worker stops: ${why}`);
  return 1;
}

function usage(message: string): number {
  process.stderr.write(`${message}\n${WORKER_USAGE}\n`);
  return 2;
}
