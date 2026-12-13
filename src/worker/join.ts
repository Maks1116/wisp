import { statSync } from "node:fs";
import { hostname } from "node:os";
import { channel, pair } from "../client/channel.ts";
import { connectOver, type Connection } from "../client/connection.ts";
import { coreName, knownCores, rememberCore, type KnownCore } from "../client/cores.ts";
import { clientFolder, deviceKey } from "../client/identity.ts";
import type { KeyPair } from "../wire/noise.ts";
import { cleanName, printable } from "../wire/text.ts";
import { realRoot } from "./paths.ts";
import { keepServing } from "./serve.ts";

export const JOIN_USAGE = "usage: wisp join [TICKET] [--dir PATH] [--name NAME] [--core CORE] [--headless]";

export type JoinIO = {
  out(line: string): void;
  err(line: string): void;
  /** Where this device keeps its key and cores, `clientFolder()` by default. */
  folder?: string;
  /** The folder offered without --dir. */
  cwd?: string;
  /** Stops the worker, as ctrl+c does. */
  signal?: AbortSignal;
};

/**
 * Runs a worker inside this process until `signal` aborts, the device is revoked, its offer is
 * refused, or a newer offer of the same device replaces it. Resolves with why it stopped. A
 * dropped link is dialled again. `first` is a connection already open to use before dialling.
 * For `wisp join`, and for a terminal UI that runs a worker beside itself.
 */
export function startWorker(opts: { core: KnownCore; keyPair: KeyPair; root: string; name?: string; note(line: string): void; signal?: AbortSignal; client?: string; first?: Connection; offered?(name: string): void }): Promise<string> {
  const client = opts.client ?? "wisp join";
  let first = opts.first;
  const dial = () => {
    const ready = first;
    first = undefined;
    return ready ? Promise.resolve(ready) : connectOver(channel(opts.core, opts.keyPair, client), client);
  };
  return keepServing(dial, { core: opts.core.name, root: opts.root, note: opts.note, ...(opts.name ? { name: opts.name } : {}), ...(opts.signal ? { stop: opts.signal } : {}), ...(opts.offered ? { offered: opts.offered } : {}) });
}

/** `wanted`, or with a number after it, so that it is none of `taken`. */
export function uniqueName(wanted: string, taken: string[]): string {
  let name = wanted;
  for (let n = 2; taken.includes(name); n++) name = `${wanted}-${n}`;
  return name;
}

function parse(argv: string[]): { ticket?: string; dir?: string; name?: string; core?: string } | undefined {
  const found: Record<string, string> = {};
  let ticket: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--headless") continue;
    if (["--dir", "--name", "--core"].includes(arg) && i + 1 < argv.length) found[arg.slice(2)] = argv[++i]!;
    else if (!arg.startsWith("--") && ticket === undefined) ticket = arg;
    else return undefined;
  }
  return { ...found, ...(ticket ? { ticket } : {}) };
}

export type JoinTarget = { core: KnownCore; keyPair: KeyPair; root: string; name?: string; first?: Connection };

/**
 * What `wisp join` works with: the folder, and the core, paired with the ticket or the one stored.
 * A number is the exit code when it cannot, the reason already said on `io.err`.
 */
export async function joinTarget(argv: string[], io: JoinIO): Promise<JoinTarget | number> {
  const args = parse(argv);
  if (!args) return io.err(JOIN_USAGE), 2;
  let root: string;
  try {
    root = realRoot(args.dir ?? io.cwd ?? process.cwd());
    if (!statSync(root).isDirectory()) throw new Error();
  } catch {
    return io.err(`wisp join: ${args.dir ?? "this folder"} is not a folder`), 2;
  }
  const folder = io.folder ?? clientFolder();
  try {
    const keyPair = deviceKey(folder);
    const found = args.ticket ? await paired(args.ticket, args.name ?? hostname(), keyPair, folder, io) : stored(folder, args.core, io);
    if (!found) return 1;
    return { core: found.core, keyPair, root, ...(args.name ? { name: args.name } : {}), ...(found.first ? { first: found.first } : {}) };
  } catch (error) {
    io.err(`wisp join: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
}

/**
 * `wisp join --headless`: with a ticket, pairs this device, keeps the core under its own name, and
 * offers the folder. Without one, offers it to the core this device paired with. Then stays, as a
 * worker, until stopped. Without `--headless` on a terminal, the UI runs beside it (src/tui/join.ts).
 */
export async function joinCommand(argv: string[], io: JoinIO): Promise<number> {
  const target = await joinTarget(argv, io);
  if (typeof target === "number") return target;
  io.out(`joining ${printable(target.core.name)} with ${target.root}. ctrl+c - stop`);
  const note = (line: string) => io.out(`${new Date().toISOString().slice(11, 19)} ${line}`);
  const why = await startWorker({ ...target, note, ...(io.signal ? { signal: io.signal } : {}) });
  if (io.signal?.aborted) return 0;
  io.err(`wisp join stops: ${why}`);
  return 1;
}

/** Pairs with the ticket, then keeps the core under the name it gives itself, made unique here. */
async function paired(ticket: string, name: string, keyPair: KeyPair, folder: string, io: JoinIO): Promise<{ core: KnownCore; first: Connection } | undefined> {
  const done = await pair({ keyPair, name, client: "wisp join", ticket });
  if (!done.ok) return io.err(`wisp join: could not pair: ${done.reason}`), undefined;
  const known = knownCores(folder);
  const draft: KnownCore = { name: "core", key: done.coreKey, addresses: done.addresses, added: Date.now() };
  const first = await connectOver(channel(draft, keyPair, "wisp join"), "wisp join");
  const same = known.find((c) => c.key === done.coreKey);
  const taken = known.filter((c) => c.key !== done.coreKey).map((c) => c.name);
  const own = cleanName(first.welcome.name);
  const core = { ...draft, name: same?.name ?? (own ? uniqueName(own, taken) : coreName(done.addresses, taken)) };
  rememberCore(folder, core, true);
  io.out(`paired as "${printable(done.device.name)}" with ${printable(core.name)}`);
  return { core, first };
}

/** The core this device paired with: the one there is, or the one named. */
function stored(folder: string, wanted: string | undefined, io: JoinIO): { core: KnownCore; first?: undefined } | undefined {
  const cores = knownCores(folder);
  const core = wanted ? cores.find((c) => c.name === wanted) : cores.length === 1 ? cores[0] : undefined;
  if (core) return { core };
  if (!cores.length) {
    io.err("wisp join lends a folder of this machine to someone's wisp, for their coding agent to work in.");
    io.err("Ask the person who runs it for an invite: they type /invite in wisp and send you the ticket.");
    return io.err("Then run, in the folder to lend: wisp join <ticket>"), undefined;
  }
  const names = cores.map((c) => printable(c.name)).join(", ");
  return io.err(wanted ? `wisp join: no core named ${printable(wanted)}. Paired with: ${names}` : `wisp join: paired with more than one core: give one with --core NAME (${names})`), undefined;
}
