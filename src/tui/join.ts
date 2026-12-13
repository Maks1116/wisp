import { knownCores } from "../client/cores.ts";
import { clientFolder } from "../client/identity.ts";
import { deadline } from "../client/kept.ts";
import { joinTarget, startWorker, type JoinIO, type JoinTarget } from "../worker/join.ts";
import { firstRunScreen } from "./first-run-screen.ts";
import { remoteUi } from "./main.ts";
import { notice, type State } from "./state.ts";
import { lentOffered } from "./workers.ts";

/** As long as pairing may take before the screen says so: the welcome's own deadline. */
export const PAIR_MS = 15_000;

/** Pairs with the invite and keeps the core, or says why not in one line for the screen. */
export async function pairInvite(ticket: string, cwd: string, folder?: string): Promise<JoinTarget | { problem: string }> {
  const said: string[] = [];
  const io: JoinIO = { out: () => {}, err: (l) => void said.push(l.replace(/^wisp join: /, "")), cwd, ...(folder ? { folder } : {}) };
  try {
    const target = await deadline(joinTarget([ticket], io), PAIR_MS);
    return typeof target === "number" ? { problem: said.at(-1) ?? "could not join" } : target;
  } catch (error) {
    return { problem: `could not join: ${(error as Error).message}` };
  }
}

/**
 * The client on the core just joined. With `lend`, the worker runs in this process beside it and
 * the new session's place is this folder: its lines become quiet notices, never text over the
 * screen, and leaving the client stops it. Without, the first connection is put away.
 */
export async function runJoined(target: JoinTarget, lend: boolean): Promise<void> {
  if (!lend) {
    target.first?.close();
    return remoteUi(target.core.name);
  }
  const stop = new AbortController();
  const early: [string, string][] = [];
  let say = (line: string, role = "textMute") => void early.push([line, role]);
  let offered = (name: string) => void (named = name);
  let named: string | undefined;
  void startWorker({ ...target, client: "wisp join", note: (line) => say(line), offered: (name) => offered(name), signal: stop.signal }).then((why) => {
    if (!stop.signal.aborted) say(`this folder is no longer lent: ${why}`, "warn");
  });
  const started = (state: State, changed: () => void) => {
    state.lending = { root: target.root };
    say = (line, role = "textMute") => void (notice(state, line, role, role === "warn" ? 20_000 : 4000), changed());
    offered = (name) => void (lentOffered(state, name), changed());
    for (const [line, role] of early.splice(0)) say(line, role);
    if (named) offered(named);
  };
  try {
    await remoteUi(target.core.name, undefined, started);
  } finally {
    stop.abort();
  }
}

/** `wisp join` on a terminal: pairs or finds the core, then the client beside the worker. */
export async function joinUi(argv: string[], io: JoinIO): Promise<number> {
  const target = await joinTarget(argv, io);
  if (typeof target === "number") return target;
  await runJoined(target, true);
  return 0;
}

/**
 * `wisp join`: the client beside the worker on a terminal, the worker alone with --headless or
 * without one. With no invite and nothing paired, the first-run screen asks for one.
 */
export async function joinEntry(argv: string[]): Promise<number> {
  if (argv.includes("--headless") || !process.stdin.isTTY || !process.stdout.isTTY) return (await import("../worker/join-main.ts")).joinMain(argv);
  if (!argv.some((a) => a.startsWith("wisp1:")) && !knownCores(clientFolder()).length) return await firstRun(false), 0;
  return joinUi(argv, { out: (l) => process.stdout.write(`${l}\n`), err: (l) => process.stderr.write(`${l}\n`) });
}

/** The first-run screen, then what was chosen: the client on the core joined, or "local" for the caller to start one. */
export async function firstRun(local: boolean): Promise<"local" | "done"> {
  const chosen = await firstRunScreen({ local, cwd: process.cwd(), pair: (ticket, cwd) => pairInvite(ticket, cwd) });
  if (chosen.kind === "local") return "local";
  if (chosen.kind === "joined") await runJoined(chosen.target, chosen.lend);
  return "done";
}
