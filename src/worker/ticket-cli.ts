import { connect } from "../client/connection.ts";

/**
 * `wisp ticket [--worker] [--approver]`, on the core's machine: a one-use ticket for pairing a
 * device, printed with how to use it. Not an approver unless asked. `--worker`: the device may
 * offer a worker at once. Talks to the local core over its socket, so only the core's machine can.
 */
export async function ticketCommand(socket: string, flags: Record<string, string | true>): Promise<number> {
  const worker = flags["--worker"] === true;
  try {
    const conn = await connect(socket, "wisp ticket");
    const made = (await conn.request({ type: "create_ticket", approver: flags["--approver"] === true, ...(worker ? { worker: true } : {}) })) as unknown as { ticket: string; expiresAt: number };
    conn.close();
    const minutes = Math.max(1, Math.round((made.expiresAt - Date.now()) / 60_000));
    process.stdout.write(`${made.ticket}\n`);
    process.stderr.write(`One use, for ${minutes} minutes. On the other machine: wisp pair <ticket> --name NAME --as CORE${worker ? ", then wisp worker --core CORE --dir FOLDER" : ""}\n`);
    return 0;
  } catch (error) {
    process.stderr.write(`wisp ticket: ${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}
