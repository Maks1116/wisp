import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { KeyPair } from "../wire/noise.ts";
import { relayKey } from "./key.ts";
import { limitsProblem, RELAY_LIMITS, type RelayLimits } from "./limits.ts";
import { startRelay } from "./server.ts";

export const RELAY_USAGE = `usage: wisp relay [--listen HOST:PORT] [--data DIR] [--files DIR] [--trust-proxy]
                  [--cert FILE --key FILE] [--allow FILE] [--limit NAME=VALUE ...]
  --listen       where to listen, 127.0.0.1:7811 by default: put a reverse proxy with TLS in front
  --data         where the relay keeps its key, $XDG_DATA_HOME/wisp-relay by default
  --files        a folder of static files to serve from /, the web client's build
  --trust-proxy  take the client's address from the proxy's X-Forwarded-For
  --cert, --key  serve TLS directly, without a proxy
  --allow        a file of core public keys in hex, one a line: only those may connect
  --limit        one of these, defaults shown:
${Object.entries(RELAY_LIMITS)
  .map(([name, value]) => `                   ${name}=${value}`)
  .join("\n")}`;

export async function relayMain(argv: string[]): Promise<void> {
  const fail = (message: string): never => {
    process.stderr.write(`${message}\n${RELAY_USAGE}\n`);
    process.exit(2);
  };
  const flags: Record<string, string> = {};
  const limits: Partial<RelayLimits> = {};
  let trustProxy = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--help" || arg === "-h") {
      process.stdout.write(`${RELAY_USAGE}\n`);
      process.exit(0);
    }
    const takesValue = ["--listen", "--data", "--files", "--cert", "--key", "--allow", "--limit"].includes(arg);
    if (arg === "--trust-proxy") {
      trustProxy = true;
    } else if (takesValue && i + 1 < argv.length) {
      i++;
      const value = argv[i]!;
      if (arg !== "--limit") {
        flags[arg] = value;
      } else {
        const [name, n] = value.split("=");
        if (!name || !Object.hasOwn(RELAY_LIMITS, name) || !n || !/^\d+$/.test(n)) {
          fail(`wisp relay: --limit ${value} is not NAME=NUMBER`);
        }
        limits[name as keyof RelayLimits] = Number(n);
      }
    } else {
      fail(`wisp relay: unknown option ${arg}`);
    }
  }
  const listen =
    /^(\[[0-9a-fA-F:.]+\]|[^:\s[\]]+):(\d{1,5})$/.exec(flags["--listen"] ?? "127.0.0.1:7811") ??
    fail("wisp relay: --listen should be host:port");
  if (Boolean(flags["--cert"]) !== Boolean(flags["--key"])) fail("wisp relay: --cert and --key go together");
  const clash = limitsProblem({ ...RELAY_LIMITS, ...limits });
  if (clash) fail(`wisp relay: ${clash}`);
  const dataHome = process.env.XDG_DATA_HOME || join(homedir(), ".local/share");
  const data = resolve(flags["--data"] ?? join(dataHome, "wisp-relay"));
  const note = (line: string) => process.stderr.write(`${new Date().toISOString()} ${line}\n`);
  let allow: Set<string> | undefined;
  if (flags["--allow"]) {
    const keys = readFileSync(flags["--allow"], "utf8")
      .split("\n")
      .map((line) => line.replace(/#.*/, "").trim().toLowerCase())
      .filter(Boolean);
    for (const key of keys) {
      if (!/^[0-9a-f]{64}$/.test(key))
        fail(`wisp relay: ${flags["--allow"]} holds ${key.slice(0, 20)}, not a key in hex`);
    }
    allow = new Set(keys);
  }
  let key: KeyPair | undefined;
  try {
    key = relayKey(data);
  } catch (error) {
    fail(`wisp relay: ${(error as Error).message}`);
  }
  const relay = startRelay({
    hostname: listen[1]!.replace(/^\[|\]$/g, ""),
    port: Number(listen[2]),
    key: key!,
    note,
    limits,
    trustProxy,
    ...(flags["--files"] ? { files: resolve(flags["--files"]) } : {}),
    ...(allow ? { allow } : {}),
    ...(flags["--cert"] ? { tls: { cert: flags["--cert"], key: flags["--key"]! } } : {}),
  });
  await new Promise<void>((done) => {
    for (const signal of ["SIGINT", "SIGTERM"] as const) {
      process.on(signal, () => {
        note("relay: stopping");
        relay.stop();
        done();
      });
    }
  });
}
