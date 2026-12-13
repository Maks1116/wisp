import { hostname } from "node:os";
import { groupCode, pair, unpairFrom, wsUrl } from "./channel.ts";
import { coreName, forgetCore, knownCores, rememberCore, storedCores } from "./cores.ts";
import { printable } from "../wire/text.ts";
import { clientFolder, deviceKey } from "./identity.ts";

export const PAIR_USAGE = `usage:
  wisp pair <ticket> [--name NAME] [--as CORE]      pair this device with a ticket from the core's devices screen
  wisp pair <host:port> [--name NAME] [--as CORE]   pair by comparing a code with the core's owner
  wisp cores                                        list the cores this device paired with
  wisp cores forget <CORE>                          forget one: pairing again is the way back`;

type Out = { out(line: string): void; err(line: string): void; folder?: string; ask?(question: string): Promise<string> };

const io = (o: Partial<Out> = {}): Required<Out> => ({
  out: o.out ?? ((l) => process.stdout.write(l + "\n")),
  err: o.err ?? ((l) => process.stderr.write(l + "\n")),
  folder: o.folder ?? clientFolder(),
  ask: o.ask ?? askLine,
});

/** A question on the terminal, answered with a line on standard input. */
async function askLine(question: string): Promise<string> {
  process.stdout.write(`${question} `);
  for await (const line of console) return line;
  return "";
}

function flags(argv: string[]): { rest: string[]; name?: string; as?: string } | undefined {
  const rest: string[] = [];
  const found: { name?: string; as?: string } = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if ((arg === "--name" || arg === "--as") && i + 1 < argv.length) found[arg.slice(2) as "name" | "as"] = argv[++i]!;
    else if (arg.startsWith("--")) return undefined;
    else rest.push(arg);
  }
  return { rest, ...found };
}

/** `wisp pair`: pairs, keeps the core under a name, and says exactly why when it cannot. Returns the exit code. */
export async function pairCommand(argv: string[], opts: Partial<Out> = {}): Promise<number> {
  const { err } = io(opts);
  try {
    return await pairing(argv, opts);
  } catch (error) {
    return err(`wisp: could not pair: ${(error as Error)?.message ?? String(error)}`), 1;
  }
}

async function pairing(argv: string[], opts: Partial<Out>): Promise<number> {
  const { out, err, folder, ask } = io(opts);
  const parsed = flags(argv);
  const target = parsed?.rest[0];
  if (!parsed || !target || parsed.rest.length > 1) return err(PAIR_USAGE), 2;
  const name = parsed.name ?? hostname();
  const keyPair = deviceKey(folder);
  const ticket = target.startsWith("wisp1:") ? target : undefined;
  if (!ticket) out(`asking ${wsUrl(target)} to pair this device as "${name}"`);
  const paired = await pair({
    keyPair,
    name,
    client: "wisp pair",
    ...(ticket ? { ticket } : { address: target }),
    waiting(code, expiresAt) {
      const minutes = Math.max(1, Math.round((expiresAt - Date.now()) / 60_000));
      out(`code ${groupCode(code)}`);
      out(`approve it on the devices screen of the computer that runs Claude if it shows the same code. Waiting up to ${minutes} min.`);
    },
    async confirm(code) {
      const answer = await ask(`Did ${parsed.as ?? target} show ${groupCode(code)}, and did you approve it there? [y/n]`);
      return /^\s*y(es)?\s*$/i.test(answer);
    },
  });
  if (!paired.ok) return err(`wisp: could not pair: ${paired.reason}`), 1;
  const taken = knownCores(folder).filter((c) => c.key !== paired.coreKey).map((c) => c.name);
  const core = parsed.as ?? coreName(paired.addresses, taken);
  rememberCore(folder, { name: core, key: paired.coreKey, addresses: paired.addresses, added: Date.now() }, true);
  out(`paired as "${printable(paired.device.name)}" with ${printable(core)}. Open it with wisp ui --core ${printable(core)}`);
  return 0;
}

/** `wisp cores` and `wisp cores forget NAME`. Returns the exit code. */
export async function coresCommand(argv: string[], opts: Partial<Out> = {}): Promise<number> {
  try {
    return await cores(argv, opts);
  } catch (error) {
    return io(opts).err(`wisp: ${(error as Error)?.message ?? String(error)}`), 1;
  }
}

async function cores(argv: string[], opts: Partial<Out>): Promise<number> {
  const { out, err, folder } = io(opts);
  if (argv[0] === "forget" && argv[1] && argv.length === 2) {
    const core = knownCores(folder).find((c) => c.name === argv[1]);
    if (!core) return err(`wisp: no computer named ${printable(argv[1])}`), 1;
    const told = await unpairFrom(core, deviceKey(folder), "wisp cores");
    forgetCore(folder, core.name);
    const name = printable(core.name);
    out(told ? `forgot ${name}, and it forgot this device.` : `forgot ${name}. It could not be reached, so it may still list this device: revoke it there from its devices screen.`);
    return 0;
  }
  if (argv.length) return err(PAIR_USAGE), 2;
  const { cores, skipped } = storedCores(folder);
  for (const line of skipped) err(`wisp: ${printable(line, 200)}`);
  if (!cores.length) out("no computers yet: an invite pasted into wisp adds one");
  for (const c of cores) out(`${printable(c.name)}   ${c.addresses.map((a) => printable(a, 300)).join(" ")}   key ${c.key.slice(0, 16)}   paired ${new Date(c.added).toISOString().slice(0, 10)}`);
  return 0;
}
