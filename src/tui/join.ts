import { joinTarget, startWorker, type JoinIO } from "../worker/join.ts";
import { remoteUi } from "./main.ts";
import { notice, type State } from "./state.ts";

/**
 * `wisp join` on a terminal: pairs or finds the core, runs the worker in this process, and opens
 * the UI on that core with the new session's place set to this folder. The worker's lines become
 * quiet notices, never text over the UI. Leaving the UI stops the worker. A worker that stops on
 * its own, replaced or revoked, says why in a notice and the UI stays.
 */
export async function joinUi(argv: string[], io: JoinIO): Promise<number> {
  const target = await joinTarget(argv, io);
  if (typeof target === "number") return target;
  const stop = new AbortController();
  const early: [string, string][] = [];
  let say = (line: string, role = "textMute") => void early.push([line, role]);
  void startWorker({ ...target, client: "wisp join", note: (line) => say(line), signal: stop.signal }).then((why) => {
    if (!stop.signal.aborted) say(`this folder is no longer lent: ${why}`, "warn");
  });
  const started = (state: State, changed: () => void) => {
    state.lending = { root: target.root };
    say = (line, role = "textMute") => void (notice(state, line, role, role === "warn" ? 20_000 : 4000), changed());
    for (const [line, role] of early.splice(0)) say(line, role);
  };
  try {
    await remoteUi(target.core.name, undefined, started);
  } finally {
    stop.abort();
  }
  return 0;
}

/** `wisp join`: the UI beside the worker on a terminal, the worker alone with --headless or without one. */
export async function joinEntry(argv: string[]): Promise<number> {
  if (argv.includes("--headless") || !process.stdin.isTTY || !process.stdout.isTTY) return (await import("../worker/join-main.ts")).joinMain(argv);
  return joinUi(argv, { out: (l) => process.stdout.write(`${l}\n`), err: (l) => process.stderr.write(`${l}\n`) });
}
