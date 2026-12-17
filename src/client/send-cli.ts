// `wisp send PATH [--to COMPUTER] [--core NAME]`: a person sends a file from this computer
// (kb/send-command.md). On the core's machine it goes through the local core, elsewhere through
// the paired core this computer lends folders to, with wisp open there.
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import type { FileProgress } from "../protocol.ts";
import { channel } from "./channel.ts";
import { type Connection, connect, connectOver } from "./connection.ts";
import { knownCores } from "./cores.ts";
import { clientFolder, deviceKey } from "./identity.ts";

export type SendIO = { out(line: string): void; cwd: string; folder?: string; socket: string };

/** Exit 0 once it arrived, 1 when it did not, 2 for a wrong command. */
export async function sendCli(argv: string[], io: SendIO): Promise<number> {
  let to: string | undefined;
  let core: string | undefined;
  let socket = io.socket;
  const rest: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if ((arg === "--to" || arg === "--core" || arg === "--socket") && i + 1 < argv.length) {
      const value = argv[++i]!;
      if (arg === "--to") to = value;
      else if (arg === "--core") core = value;
      else socket = value;
    } else if (arg.startsWith("--")) {
      io.out(`wisp send: unknown option ${arg}`);
      return 2;
    } else rest.push(arg);
  }
  if (rest.length !== 1) {
    io.out("usage: wisp send PATH [--to COMPUTER] [--core NAME] [--socket PATH]");
    return 2;
  }
  const path = resolve(io.cwd, rest[0]!.replace(/^~(?=$|[\\/])/, homedir()));
  if (!existsSync(path)) {
    io.out(`wisp send: no file or folder ${path}`);
    return 1;
  }
  let conn: Connection;
  try {
    conn = await open({ ...io, socket }, core);
  } catch (error) {
    io.out(`wisp send: ${(error as Error).message}`);
    return 1;
  }
  try {
    const sending = await conn.request({ type: "send_file", path, ...(to ? { to } : {}) });
    io.out(`sending ${sending.name}`);
    return await finished(conn, sending.transfer, io);
  } catch (error) {
    io.out(`wisp send: ${(error as Error).message}`);
    return 1;
  } finally {
    conn.close();
  }
}

/** The local core, else the one paired core, else the one named. */
async function open(io: SendIO, name: string | undefined): Promise<Connection> {
  if (!name) {
    const local = await connect(io.socket, "wisp send").catch(() => undefined);
    if (local) return local;
  }
  const folder = io.folder ?? clientFolder();
  const cores = knownCores(folder);
  const core = name ? cores.find((c) => c.name === name) : cores.length === 1 ? cores[0] : undefined;
  if (!core) {
    if (name) throw new Error(`no paired computer ${name}`);
    throw new Error(
      cores.length ? `name one with --core: ${cores.map((c) => c.name).join(", ")}` : "wisp is not running here",
    );
  }
  return connectOver(channel(core, deviceKey(folder), "wisp send"), "wisp send");
}

/** Waits for the transfer's last word: arrived, or why not. */
async function finished(conn: Connection, transfer: string, io: SendIO): Promise<number> {
  for await (const s of conn.status) {
    if (s.type !== "file_progress" || s.transfer !== transfer) continue;
    const p = s as FileProgress;
    if (p.state === "done") {
      io.out(`${p.name} reached ${p.to}${p.text ? `: ${p.text}` : ""}`);
      return 0;
    }
    if (p.state === "failed") {
      io.out(`${p.name} did not reach ${p.to}: ${p.text ?? ""}`);
      return 1;
    }
  }
  io.out("wisp send: the connection closed before the file arrived");
  return 1;
}
